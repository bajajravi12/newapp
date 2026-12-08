import type { D1LikeDatabase } from '../db/types';
import { generateId, generateToken } from '../core/crypto';
import { AppError } from '../core/errors';
import { validateDisplayName, validateSafeAvatarUrl } from '../core/validation';
import type { ConversationSummary, GroupMemberInfo, GroupRole } from '../../shared/types';
import { listConversations } from './messagingService';

async function getGroupAndMyMembership(
  db: D1LikeDatabase,
  groupId: string,
  userId: string
): Promise<{
  groupId: string;
  conversationId: string;
  name: string;
  requireApproval: boolean;
  myRole: GroupRole;
  myStatus: string;
}> {
  const row = await db
    .prepare(
      `SELECT g.id as group_id, g.conversation_id, g.name, g.require_approval, gm.role, gm.status
       FROM groups g
       JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = ?
       WHERE g.id = ?`
    )
    .bind(userId, groupId)
    .first<Record<string, unknown>>();

  if (!row || row.status !== 'active') {
    throw new AppError(403, 'NOT_GROUP_MEMBER', 'You are not an active member of this group.');
  }
  return {
    groupId: String(row.group_id),
    conversationId: String(row.conversation_id),
    name: String(row.name),
    requireApproval: Boolean(row.require_approval),
    myRole: row.role as GroupRole,
    myStatus: String(row.status),
  };
}

function assertGroupAdmin(role: GroupRole): void {
  if (role !== 'owner' && role !== 'admin') {
    throw new AppError(403, 'GROUP_ADMIN_REQUIRED', 'Only group admins or owners can perform this action.');
  }
}

export async function createGroup(
  db: D1LikeDatabase,
  creatorId: string,
  input: {
    name: string;
    description?: string;
    avatarUrl?: string | null;
    memberIds?: string[];
    requireApproval?: boolean;
    onlyAdminsPost?: boolean;
  }
): Promise<ConversationSummary> {
  const name = validateDisplayName(input.name);
  const description = (input.description ?? '').trim().slice(0, 300);
  const avatarUrl = validateSafeAvatarUrl(input.avatarUrl ?? null);
  const now = Date.now();
  const convId = generateId('conv');
  const groupId = generateId('grp');
  const inviteCode = generateToken(6).toUpperCase();

  const uniqueMemberIds = Array.from(
    new Set((input.memberIds ?? []).filter((id) => id && id !== creatorId))
  ).slice(0, 50);

  const stmts = [
    db
      .prepare(
        `INSERT INTO conversations (id, type, title, created_by, last_seq, last_message_preview, last_message_at, created_at, updated_at)
         VALUES (?, 'group', ?, ?, 1, ?, ?, ?, ?)`
      )
      .bind(convId, name, creatorId, `${name} created`, now, now, now),
    db
      .prepare(
        `INSERT INTO groups (
          id, conversation_id, name, description, avatar_url, invite_code,
          require_approval, only_admins_post, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        groupId,
        convId,
        name,
        description,
        avatarUrl,
        inviteCode,
        input.requireApproval ? 1 : 0,
        input.onlyAdminsPost ? 1 : 0,
        creatorId,
        now,
        now
      ),
    db
      .prepare(
        `INSERT INTO conversation_members (conversation_id, user_id, role, unread_count, last_read_seq, joined_at)
         VALUES (?, ?, 'owner', 0, 1, ?)`
      )
      .bind(convId, creatorId, now),
    db
      .prepare(
        `INSERT INTO group_members (group_id, user_id, role, status, added_by, created_at, updated_at)
         VALUES (?, ?, 'owner', 'active', ?, ?, ?)`
      )
      .bind(groupId, creatorId, creatorId, now, now),
    db
      .prepare(
        `INSERT INTO messages (id, conversation_id, sender_id, client_message_id, seq, type, content, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, 'system', ?, ?, ?)`
      )
      .bind(generateId('msg'), convId, creatorId, generateId('sys'), `Group "${name}" created`, now, now),
  ];

  for (const mid of uniqueMemberIds) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO conversation_members (conversation_id, user_id, role, unread_count, last_read_seq, joined_at)
           VALUES (?, ?, 'member', 1, 0, ?)`
        )
        .bind(convId, mid, now),
      db
        .prepare(
          `INSERT OR IGNORE INTO group_members (group_id, user_id, role, status, added_by, created_at, updated_at)
           VALUES (?, ?, 'member', 'active', ?, ?, ?)`
        )
        .bind(groupId, mid, creatorId, now, now)
    );
  }

  await db.batch(stmts);

  const list = await listConversations(db, creatorId);
  const created = list.find((c) => c.id === convId);
  if (!created) throw new AppError(500, 'GROUP_CREATE_FAILED', 'Failed to load created group.');
  return created;
}

export async function listGroupMembers(
  db: D1LikeDatabase,
  groupId: string,
  requesterId: string
): Promise<GroupMemberInfo[]> {
  const me = await getGroupAndMyMembership(db, groupId, requesterId);
  const includePending = me.myRole === 'owner' || me.myRole === 'admin';

  const { results } = await db
    .prepare(
      `SELECT gm.user_id, gm.role, gm.status, gm.created_at,
              u.username, u.display_name, u.avatar_url, u.is_online
       FROM group_members gm
       JOIN users u ON u.id = gm.user_id
       WHERE gm.group_id = ? AND gm.status IN (${includePending ? "'active','pending'" : "'active'"})
       ORDER BY CASE gm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.display_name ASC`
    )
    .bind(groupId)
    .all<Record<string, unknown>>();

  return results.map((r) => ({
    userId: String(r.user_id),
    username: String(r.username),
    displayName: String(r.display_name),
    avatarUrl: r.avatar_url ? String(r.avatar_url) : null,
    isOnline: Boolean(r.is_online),
    role: r.role as GroupRole,
    status: r.status as GroupMemberInfo['status'],
    joinedAt: Number(r.created_at),
  }));
}

export async function updateGroupSettings(
  db: D1LikeDatabase,
  groupId: string,
  requesterId: string,
  patch: {
    name?: string;
    description?: string;
    avatarUrl?: string | null;
    requireApproval?: boolean;
    onlyAdminsPost?: boolean;
    announcement?: string | null;
    regenerateInvite?: boolean;
  }
): Promise<void> {
  const me = await getGroupAndMyMembership(db, groupId, requesterId);
  assertGroupAdmin(me.myRole);

  const row = await db.prepare('SELECT * FROM groups WHERE id = ?').bind(groupId).first<Record<string, unknown>>();
  if (!row) throw new AppError(404, 'GROUP_NOT_FOUND', 'Group not found.');

  const name = patch.name !== undefined ? validateDisplayName(patch.name) : String(row.name);
  const description =
    patch.description !== undefined ? patch.description.trim().slice(0, 300) : String(row.description ?? '');
  const avatarUrl =
    patch.avatarUrl !== undefined
      ? validateSafeAvatarUrl(patch.avatarUrl)
      : row.avatar_url
      ? String(row.avatar_url)
      : null;
  const requireApproval =
    patch.requireApproval !== undefined ? (patch.requireApproval ? 1 : 0) : Number(row.require_approval);
  const onlyAdminsPost =
    patch.onlyAdminsPost !== undefined ? (patch.onlyAdminsPost ? 1 : 0) : Number(row.only_admins_post);
  const announcement =
    patch.announcement !== undefined
      ? patch.announcement
        ? patch.announcement.trim().slice(0, 500)
        : null
      : (row.announcement as string | null);
  const announcementUpdatedAt =
    patch.announcement !== undefined ? Date.now() : (row.announcement_updated_at as number | null);
  const inviteCode = patch.regenerateInvite ? generateToken(6).toUpperCase() : String(row.invite_code);
  const now = Date.now();

  await db.batch([
    db
      .prepare(
        `UPDATE groups
         SET name = ?, description = ?, avatar_url = ?, require_approval = ?, only_admins_post = ?,
             announcement = ?, announcement_updated_at = ?, invite_code = ?, updated_at = ?
         WHERE id = ?`
      )
      .bind(
        name,
        description,
        avatarUrl,
        requireApproval,
        onlyAdminsPost,
        announcement,
        announcementUpdatedAt,
        inviteCode,
        now,
        groupId
      ),
    db
      .prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?')
      .bind(name, now, me.conversationId),
  ]);
}

export async function addGroupMember(
  db: D1LikeDatabase,
  groupId: string,
  requesterId: string,
  targetUserId: string
): Promise<void> {
  const me = await getGroupAndMyMembership(db, groupId, requesterId);
  assertGroupAdmin(me.myRole);

  const user = await db
    .prepare("SELECT id FROM users WHERE id = ? AND status = 'active'")
    .bind(targetUserId)
    .first<{ id: string }>();
  if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');

  const now = Date.now();
  await db.batch([
    db
      .prepare(
        `INSERT INTO group_members (group_id, user_id, role, status, added_by, created_at, updated_at)
         VALUES (?, ?, 'member', 'active', ?, ?, ?)
         ON CONFLICT(group_id, user_id) DO UPDATE SET status = 'active', role = 'member', updated_at = excluded.updated_at`
      )
      .bind(groupId, targetUserId, requesterId, now, now),
    db
      .prepare(
        `INSERT INTO conversation_members (conversation_id, user_id, role, unread_count, last_read_seq, joined_at)
         VALUES (?, ?, 'member', 0, 0, ?)
         ON CONFLICT(conversation_id, user_id) DO UPDATE SET hidden_at = NULL`
      )
      .bind(me.conversationId, targetUserId, now),
  ]);
}

export async function updateGroupMemberRoleOrStatus(
  db: D1LikeDatabase,
  groupId: string,
  requesterId: string,
  targetUserId: string,
  action: { role?: 'admin' | 'member'; remove?: boolean; approvePending?: boolean }
): Promise<void> {
  const me = await getGroupAndMyMembership(db, groupId, requesterId);
  assertGroupAdmin(me.myRole);

  const target = await db
    .prepare('SELECT role, status FROM group_members WHERE group_id = ? AND user_id = ?')
    .bind(groupId, targetUserId)
    .first<{ role: GroupRole; status: string }>();
  if (!target) throw new AppError(404, 'MEMBER_NOT_FOUND', 'Group member not found.');
  if (target.role === 'owner') {
    throw new AppError(403, 'CANNOT_MODIFY_OWNER', 'Group owner cannot be demoted or removed.');
  }

  const now = Date.now();
  if (action.remove) {
    await db.batch([
      db
        .prepare("UPDATE group_members SET status = 'removed', updated_at = ? WHERE group_id = ? AND user_id = ?")
        .bind(now, groupId, targetUserId),
      db
        .prepare('DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?')
        .bind(me.conversationId, targetUserId),
    ]);
    return;
  }

  if (action.approvePending && target.status === 'pending') {
    await db.batch([
      db
        .prepare("UPDATE group_members SET status = 'active', updated_at = ? WHERE group_id = ? AND user_id = ?")
        .bind(now, groupId, targetUserId),
      db
        .prepare(
          `INSERT INTO conversation_members (conversation_id, user_id, role, unread_count, last_read_seq, joined_at)
           VALUES (?, ?, 'member', 0, 0, ?)
           ON CONFLICT(conversation_id, user_id) DO UPDATE SET hidden_at = NULL`
        )
        .bind(me.conversationId, targetUserId, now),
    ]);
    return;
  }

  if (action.role) {
    await db.batch([
      db
        .prepare('UPDATE group_members SET role = ?, updated_at = ? WHERE group_id = ? AND user_id = ?')
        .bind(action.role, now, groupId, targetUserId),
      db
        .prepare('UPDATE conversation_members SET role = ? WHERE conversation_id = ? AND user_id = ?')
        .bind(action.role, me.conversationId, targetUserId),
    ]);
  }
}

export async function leaveGroup(
  db: D1LikeDatabase,
  groupId: string,
  userId: string
): Promise<void> {
  const me = await getGroupAndMyMembership(db, groupId, userId);
  const now = Date.now();

  if (me.myRole === 'owner') {
    const successor = await db
      .prepare(
        `SELECT user_id FROM group_members
         WHERE group_id = ? AND user_id != ? AND status = 'active'
         ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, created_at ASC
         LIMIT 1`
      )
      .bind(groupId, userId)
      .first<{ user_id: string }>();

    if (successor) {
      await db.batch([
        db
          .prepare("UPDATE group_members SET role = 'owner', updated_at = ? WHERE group_id = ? AND user_id = ?")
          .bind(now, groupId, successor.user_id),
        db
          .prepare("UPDATE conversation_members SET role = 'owner' WHERE conversation_id = ? AND user_id = ?")
          .bind(me.conversationId, successor.user_id),
      ]);
    }
  }

  await db.batch([
    db
      .prepare("UPDATE group_members SET status = 'removed', updated_at = ? WHERE group_id = ? AND user_id = ?")
      .bind(now, groupId, userId),
    db
      .prepare('DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?')
      .bind(me.conversationId, userId),
  ]);
}

export async function joinGroupByInviteCode(
  db: D1LikeDatabase,
  inviteCode: string,
  userId: string
): Promise<{ status: 'joined' | 'pending'; groupName: string; conversationId: string }> {
  const code = inviteCode.trim().toUpperCase();
  const grp = await db
    .prepare('SELECT id, conversation_id, name, require_approval FROM groups WHERE invite_code = ?')
    .bind(code)
    .first<{ id: string; conversation_id: string; name: string; require_approval: number }>();

  if (!grp) {
    throw new AppError(404, 'INVALID_INVITE_CODE', 'Group invite code is invalid or expired.');
  }

  const existing = await db
    .prepare('SELECT status FROM group_members WHERE group_id = ? AND user_id = ?')
    .bind(grp.id, userId)
    .first<{ status: string }>();

  if (existing && existing.status === 'active') {
    return { status: 'joined', groupName: grp.name, conversationId: grp.conversation_id };
  }

  const now = Date.now();
  if (grp.require_approval) {
    await db
      .prepare(
        `INSERT INTO group_members (group_id, user_id, role, status, created_at, updated_at)
         VALUES (?, ?, 'member', 'pending', ?, ?)
         ON CONFLICT(group_id, user_id) DO UPDATE SET status = 'pending', updated_at = excluded.updated_at`
      )
      .bind(grp.id, userId, now, now)
      .run();
    return { status: 'pending', groupName: grp.name, conversationId: grp.conversation_id };
  }

  await db.batch([
    db
      .prepare(
        `INSERT INTO group_members (group_id, user_id, role, status, created_at, updated_at)
         VALUES (?, ?, 'member', 'active', ?, ?)
         ON CONFLICT(group_id, user_id) DO UPDATE SET status = 'active', updated_at = excluded.updated_at`
      )
      .bind(grp.id, userId, now, now),
    db
      .prepare(
        `INSERT INTO conversation_members (conversation_id, user_id, role, unread_count, last_read_seq, joined_at)
         VALUES (?, ?, 'member', 0, 0, ?)
         ON CONFLICT(conversation_id, user_id) DO UPDATE SET hidden_at = NULL`
      )
      .bind(grp.conversation_id, userId, now),
  ]);

  return { status: 'joined', groupName: grp.name, conversationId: grp.conversation_id };
}

export async function searchGroups(
  db: D1LikeDatabase,
  userId: string,
  query: string,
  limit = 20
): Promise<Array<{ id: string; conversationId: string; name: string; description: string; avatarUrl: string | null; memberCount: number }>> {
  const clean = query.trim().toLowerCase();
  const pattern = clean ? `%${clean}%` : '%';
  const { results } = await db
    .prepare(
      `SELECT g.id, g.conversation_id, g.name, g.description, g.avatar_url,
              (SELECT COUNT(*) FROM group_members gm2 WHERE gm2.group_id = g.id AND gm2.status = 'active') as member_count
       FROM groups g
       JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = ? AND gm.status = 'active'
       WHERE LOWER(g.name) LIKE ? OR LOWER(g.description) LIKE ?
       ORDER BY g.updated_at DESC
       LIMIT ?`
    )
    .bind(userId, pattern, pattern, Math.min(limit, 30))
    .all<Record<string, unknown>>();

  return results.map((r) => ({
    id: String(r.id),
    conversationId: String(r.conversation_id),
    name: String(r.name),
    description: String(r.description ?? ''),
    avatarUrl: r.avatar_url ? String(r.avatar_url) : null,
    memberCount: Number(r.member_count ?? 1),
  }));
}
