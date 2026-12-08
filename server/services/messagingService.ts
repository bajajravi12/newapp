import type { D1LikeDatabase } from '../db/types';
import { generateId } from '../core/crypto';
import { AppError } from '../core/errors';
import { validateMessageContent } from '../core/validation';
import type {
  ConversationSummary,
  GroupMetadata,
  MessageRecord,
  MessageType,
  PublicUser,
  ReactionSummary,
  ReceiptStatus,
} from '../../shared/types';

export async function assertConversationMember(
  db: D1LikeDatabase,
  conversationId: string,
  userId: string
): Promise<{
  conversation_id: string;
  type: 'direct' | 'group' | 'saved';
  role: string;
  cleared_before_seq: number;
  last_read_seq: number;
}> {
  const row = await db
    .prepare(
      `SELECT cm.conversation_id, cm.role, cm.cleared_before_seq, cm.last_read_seq, c.type
       FROM conversation_members cm
       JOIN conversations c ON c.id = cm.conversation_id
       WHERE cm.conversation_id = ? AND cm.user_id = ?`
    )
    .bind(conversationId, userId)
    .first<{
      conversation_id: string;
      type: 'direct' | 'group' | 'saved';
      role: string;
      cleared_before_seq: number;
      last_read_seq: number;
    }>();

  if (!row) {
    throw new AppError(403, 'FORBIDDEN_CONVERSATION', 'You are not a member of this conversation.');
  }
  return row;
}

export async function listConversations(
  db: D1LikeDatabase,
  userId: string,
  options?: { archived?: boolean }
): Promise<ConversationSummary[]> {
  const archivedFlag = options?.archived ? 1 : 0;

  // Batched metadata query (no N+1 per-conversation message lookups)
  const { results: convRows } = await db
    .prepare(
      `SELECT
         c.id, c.type, c.title, c.last_message_id, c.last_message_preview, c.last_message_at,
         cm.unread_count, cm.last_read_seq, cm.muted_until, cm.is_archived,
         g.id as group_id, g.name as group_name, g.description as group_description,
         g.avatar_url as group_avatar, g.invite_code, g.require_approval, g.only_admins_post,
         g.announcement, g.announcement_updated_at, g.created_by as group_created_by, g.created_at as group_created_at,
         gm.role as group_role
       FROM conversation_members cm
       JOIN conversations c ON c.id = cm.conversation_id
       LEFT JOIN groups g ON g.conversation_id = c.id
       LEFT JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = ? AND gm.status = 'active'
       WHERE cm.user_id = ?
         AND cm.is_archived = ?
         AND cm.hidden_at IS NULL
       ORDER BY COALESCE(c.last_message_at, c.created_at) DESC
       LIMIT 100`
    )
    .bind(userId, userId, archivedFlag)
    .all<Record<string, unknown>>();

  if (convRows.length === 0) return [];

  const directIds = convRows.filter((c) => c.type === 'direct').map((c) => String(c.id));
  const otherUserByConv = new Map<string, PublicUser>();

  if (directIds.length > 0) {
    const placeholders = directIds.map(() => '?').join(',');
    const { results: peerRows } = await db
      .prepare(
        `SELECT cm.conversation_id, u.*, s.last_seen_visibility, s.profile_photo_visibility
         FROM conversation_members cm
         JOIN users u ON u.id = cm.user_id
         LEFT JOIN user_settings s ON s.user_id = u.id
         WHERE cm.conversation_id IN (${placeholders}) AND cm.user_id != ?`
      )
      .bind(...directIds, userId)
      .all<Record<string, unknown>>();

    for (const r of peerRows) {
      const hidePhoto = r.profile_photo_visibility === 'nobody';
      const hideSeen = r.last_seen_visibility === 'nobody';
      otherUserByConv.set(String(r.conversation_id), {
        id: String(r.id),
        username: String(r.username),
        displayName: String(r.display_name),
        avatarUrl: hidePhoto ? null : r.avatar_url ? String(r.avatar_url) : null,
        bio: String(r.bio ?? ''),
        isOnline: hideSeen ? false : Boolean(r.is_online),
        lastSeenAt: hideSeen ? null : r.last_seen_at ? Number(r.last_seen_at) : null,
        status: (r.status as 'active' | 'suspended') ?? 'active',
        createdAt: Number(r.created_at),
      });
    }
  }

  return convRows.map((row) => {
    const convId = String(row.id);
    const type = row.type as 'direct' | 'group' | 'saved';
    const otherUser = type === 'direct' ? otherUserByConv.get(convId) ?? null : null;

    let group: GroupMetadata | null = null;
    if (type === 'group' && row.group_id) {
      group = {
        id: String(row.group_id),
        conversationId: convId,
        name: String(row.group_name),
        description: String(row.group_description ?? ''),
        avatarUrl: row.group_avatar ? String(row.group_avatar) : null,
        inviteCode: String(row.invite_code),
        requireApproval: Boolean(row.require_approval),
        onlyAdminsPost: Boolean(row.only_admins_post),
        announcement: row.announcement ? String(row.announcement) : null,
        announcementUpdatedAt: row.announcement_updated_at ? Number(row.announcement_updated_at) : null,
        myRole: (row.group_role as 'owner' | 'admin' | 'member') ?? 'member',
        createdBy: String(row.group_created_by),
        createdAt: Number(row.group_created_at),
      };
    }

    const title =
      type === 'direct'
        ? otherUser?.displayName ?? 'Direct Message'
        : type === 'group'
        ? group?.name ?? String(row.title ?? 'Group')
        : 'Saved Messages';

    const avatarUrl =
      type === 'direct'
        ? otherUser?.avatarUrl ?? null
        : type === 'group'
        ? group?.avatarUrl ?? null
        : null;

    return {
      id: convId,
      type,
      title,
      avatarUrl,
      unreadCount: Number(row.unread_count ?? 0),
      lastReadSeq: Number(row.last_read_seq ?? 0),
      mutedUntil: row.muted_until ? Number(row.muted_until) : null,
      isArchived: Boolean(row.is_archived),
      lastMessageId: row.last_message_id ? String(row.last_message_id) : null,
      lastMessagePreview: row.last_message_preview ? String(row.last_message_preview) : null,
      lastMessageAt: row.last_message_at ? Number(row.last_message_at) : null,
      otherUser,
      group,
    };
  });
}

export async function getOrCreateDirectConversation(
  db: D1LikeDatabase,
  userId: string,
  targetUserId: string
): Promise<ConversationSummary> {
  if (userId === targetUserId) {
    // Return or create Saved Messages
    const existingSaved = await db
      .prepare(`SELECT id FROM conversations WHERE direct_key = ?`)
      .bind(`saved:${userId}`)
      .first<{ id: string }>();
    if (existingSaved) {
      const list = await listConversations(db, userId);
      const found = list.find((c) => c.id === existingSaved.id);
      if (found) return found;
    }
  }

  const target = await db
    .prepare('SELECT id, status FROM users WHERE id = ?')
    .bind(targetUserId)
    .first<{ id: string; status: string }>();
  if (!target || target.status !== 'active') {
    throw new AppError(404, 'USER_NOT_FOUND', 'Recipient user not found.');
  }

  const blocked = await db
    .prepare(
      `SELECT 1 FROM user_blocks
       WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)`
    )
    .bind(userId, targetUserId, targetUserId, userId)
    .first();
  if (blocked) {
    throw new AppError(403, 'USER_BLOCKED', 'Cannot start conversation due to block settings.');
  }

  const [a, b] = [userId, targetUserId].sort();
  const directKey = `${a}:${b}`;
  const existing = await db
    .prepare('SELECT id FROM conversations WHERE direct_key = ?')
    .bind(directKey)
    .first<{ id: string }>();

  const now = Date.now();
  let convId: string;

  if (existing) {
    convId = existing.id;
    // Restore hidden_at / unarchive if user reopens the conversation
    await db
      .prepare(
        `UPDATE conversation_members SET hidden_at = NULL, is_archived = 0
         WHERE conversation_id = ? AND user_id = ?`
      )
      .bind(convId, userId)
      .run();
  } else {
    convId = generateId('conv');
    await db.batch([
      db
        .prepare(
          `INSERT INTO conversations (id, type, title, direct_key, created_by, last_seq, created_at, updated_at)
           VALUES (?, 'direct', '', ?, ?, 0, ?, ?)`
        )
        .bind(convId, directKey, userId, now, now),
      db
        .prepare(
          `INSERT INTO conversation_members (conversation_id, user_id, role, unread_count, last_read_seq, joined_at)
           VALUES (?, ?, 'member', 0, 0, ?)`
        )
        .bind(convId, userId, now),
      db
        .prepare(
          `INSERT INTO conversation_members (conversation_id, user_id, role, unread_count, last_read_seq, joined_at)
           VALUES (?, ?, 'member', 0, 0, ?)`
        )
        .bind(convId, targetUserId, now),
    ]);
  }

  const list = await listConversations(db, userId);
  const found = list.find((c) => c.id === convId);
  if (!found) {
    throw new AppError(500, 'CONVERSATION_LOAD_FAILED', 'Failed to load conversation.');
  }
  return found;
}

export async function hydrateMessages(
  db: D1LikeDatabase,
  viewerId: string,
  rawRows: Array<Record<string, unknown>>
): Promise<MessageRecord[]> {
  if (rawRows.length === 0) return [];

  const msgIds = rawRows.map((r) => String(r.id));
  const placeholders = msgIds.map(() => '?').join(',');

  // Batched hydration of reactions, stars, pins, receipts, and reply previews
  const [reactionsRes, starredRes, pinnedRes, receiptsRes] = await Promise.all([
    db
      .prepare(
        `SELECT message_id, user_id, emoji FROM message_reactions WHERE message_id IN (${placeholders})`
      )
      .bind(...msgIds)
      .all<{ message_id: string; user_id: string; emoji: string }>(),
    db
      .prepare(
        `SELECT message_id FROM message_starred WHERE user_id = ? AND message_id IN (${placeholders})`
      )
      .bind(viewerId, ...msgIds)
      .all<{ message_id: string }>(),
    db
      .prepare(`SELECT message_id FROM message_pinned WHERE message_id IN (${placeholders})`)
      .bind(...msgIds)
      .all<{ message_id: string }>(),
    db
      .prepare(
        `SELECT message_id, user_id, status FROM message_receipts WHERE message_id IN (${placeholders})`
      )
      .bind(...msgIds)
      .all<{ message_id: string; user_id: string; status: ReceiptStatus }>(),
  ]);

  const replyIds = Array.from(
    new Set(rawRows.map((r) => (r.reply_to_id ? String(r.reply_to_id) : null)).filter(Boolean) as string[])
  );
  const replyMap = new Map<string, MessageRecord['replyTo']>();
  if (replyIds.length > 0) {
    const rPlaceholders = replyIds.map(() => '?').join(',');
    const { results: replyRows } = await db
      .prepare(
        `SELECT m.id, m.sender_id, m.type, m.content, m.deleted_for_everyone, u.display_name
         FROM messages m
         JOIN users u ON u.id = m.sender_id
         WHERE m.id IN (${rPlaceholders})`
      )
      .bind(...replyIds)
      .all<Record<string, unknown>>();
    for (const rr of replyRows) {
      replyMap.set(String(rr.id), {
        id: String(rr.id),
        senderId: String(rr.sender_id),
        senderName: String(rr.display_name),
        type: rr.type as MessageType,
        content: rr.deleted_for_everyone ? 'Message deleted' : String(rr.content),
        deletedForEveryone: Boolean(rr.deleted_for_everyone),
      });
    }
  }

  const reactionGroupMap = new Map<string, Map<string, string[]>>();
  for (const r of reactionsRes.results) {
    let byEmoji = reactionGroupMap.get(r.message_id);
    if (!byEmoji) {
      byEmoji = new Map();
      reactionGroupMap.set(r.message_id, byEmoji);
    }
    const list = byEmoji.get(r.emoji) ?? [];
    list.push(r.user_id);
    byEmoji.set(r.emoji, list);
  }

  const starredSet = new Set(starredRes.results.map((r) => r.message_id));
  const pinnedSet = new Set(pinnedRes.results.map((r) => r.message_id));

  const receiptMap = new Map<string, { status: ReceiptStatus; readCount: number }>();
  for (const r of receiptsRes.results) {
    const cur = receiptMap.get(r.message_id) ?? { status: 'sent' as ReceiptStatus, readCount: 0 };
    if (r.status === 'read') {
      cur.status = 'read';
      cur.readCount += 1;
    } else if (r.status === 'delivered' && cur.status === 'sent') {
      cur.status = 'delivered';
    }
    receiptMap.set(r.message_id, cur);
  }

  return rawRows.map((row) => {
    const id = String(row.id);
    const deleted = Boolean(row.deleted_for_everyone);
    const byEmoji = reactionGroupMap.get(id);
    const reactions: ReactionSummary[] = byEmoji
      ? Array.from(byEmoji.entries()).map(([emoji, userIds]) => ({
          emoji,
          count: userIds.length,
          reactedByMe: userIds.includes(viewerId),
          userIds,
        }))
      : [];

    const receiptInfo = receiptMap.get(id);

    return {
      id,
      conversationId: String(row.conversation_id),
      senderId: String(row.sender_id),
      senderUsername: String(row.sender_username),
      senderDisplayName: String(row.sender_display_name),
      senderAvatarUrl: row.sender_avatar_url ? String(row.sender_avatar_url) : null,
      clientMessageId: String(row.client_message_id),
      seq: Number(row.seq),
      type: row.type as MessageType,
      content: deleted ? 'This message was deleted' : String(row.content),
      replyToId: row.reply_to_id ? String(row.reply_to_id) : null,
      replyTo: row.reply_to_id ? replyMap.get(String(row.reply_to_id)) ?? null : null,
      forwardedFromId: row.forwarded_from_id ? String(row.forwarded_from_id) : null,
      attachment:
        !deleted && row.attachment_id
          ? {
              id: String(row.attachment_id),
              fileName: String(row.att_file_name),
              mimeType: String(row.att_mime_type),
              sizeBytes: Number(row.att_size_bytes),
              durationMs: row.att_duration_ms ? Number(row.att_duration_ms) : null,
              width: row.att_width ? Number(row.att_width) : null,
              height: row.att_height ? Number(row.att_height) : null,
              url: `/api/attachments/${String(row.attachment_id)}`,
            }
          : null,
      isEdited: Boolean(row.is_edited),
      editedAt: row.edited_at ? Number(row.edited_at) : null,
      deletedForEveryone: deleted,
      isStarred: starredSet.has(id),
      isPinned: pinnedSet.has(id),
      reactions,
      receiptStatus: receiptInfo?.status ?? 'sent',
      readByCount: receiptInfo?.readCount ?? 0,
      createdAt: Number(row.created_at),
    };
  });
}

export async function listConversationMessages(
  db: D1LikeDatabase,
  conversationId: string,
  userId: string,
  params: { beforeSeq?: number; afterSeq?: number; limit?: number }
): Promise<{ messages: MessageRecord[]; hasMore: boolean }> {
  const membership = await assertConversationMember(db, conversationId, userId);
  const limit = Math.min(Math.max(params.limit ?? 40, 1), 100);

  let whereExtra = '';
  const bindings: unknown[] = [userId, conversationId, membership.cleared_before_seq];

  if (params.beforeSeq !== undefined && Number.isFinite(params.beforeSeq)) {
    whereExtra = 'AND m.seq < ?';
    bindings.push(params.beforeSeq);
  } else if (params.afterSeq !== undefined && Number.isFinite(params.afterSeq)) {
    whereExtra = 'AND m.seq > ?';
    bindings.push(params.afterSeq);
  }

  const orderDir = params.afterSeq !== undefined ? 'ASC' : 'DESC';
  bindings.push(limit + 1);

  const { results } = await db
    .prepare(
      `SELECT
         m.*,
         u.username as sender_username, u.display_name as sender_display_name, u.avatar_url as sender_avatar_url,
         a.file_name as att_file_name, a.mime_type as att_mime_type, a.size_bytes as att_size_bytes,
         a.duration_ms as att_duration_ms, a.width as att_width, a.height as att_height
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       LEFT JOIN attachments a ON a.id = m.attachment_id
       LEFT JOIN message_hidden mh ON mh.message_id = m.id AND mh.user_id = ?
       WHERE m.conversation_id = ?
         AND m.seq > ?
         AND mh.message_id IS NULL
         ${whereExtra}
       ORDER BY m.seq ${orderDir}
       LIMIT ?`
    )
    .bind(...bindings)
    .all<Record<string, unknown>>();

  const hasMore = results.length > limit;
  const sliced = hasMore ? results.slice(0, limit) : results;
  if (orderDir === 'DESC') {
    sliced.reverse();
  }

  const messages = await hydrateMessages(db, userId, sliced);
  return { messages, hasMore };
}

export async function sendMessage(
  db: D1LikeDatabase,
  input: {
    conversationId: string;
    senderId: string;
    clientMessageId: string;
    type?: MessageType;
    content?: string;
    replyToId?: string | null;
    forwardedFromId?: string | null;
    attachmentId?: string | null;
  }
): Promise<{ message: MessageRecord; duplicate: boolean; recipientIds: string[] }> {
  const member = await assertConversationMember(db, input.conversationId, input.senderId);

  // Check group posting permissions & blocks
  if (member.type === 'group') {
    const grp = await db
      .prepare(
        `SELECT g.only_admins_post, gm.role, gm.status
         FROM groups g
         JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = ?
         WHERE g.conversation_id = ?`
      )
      .bind(input.senderId, input.conversationId)
      .first<{ only_admins_post: number; role: string; status: string }>();

    if (!grp || grp.status !== 'active') {
      throw new AppError(403, 'NOT_GROUP_MEMBER', 'You are no longer an active member of this group.');
    }
    if (grp.only_admins_post && grp.role === 'member') {
      throw new AppError(403, 'ADMINS_ONLY_POST', 'Only group admins can send messages in this group.');
    }
  } else if (member.type === 'direct') {
    const peer = await db
      .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id != ?')
      .bind(input.conversationId, input.senderId)
      .first<{ user_id: string }>();
    if (peer) {
      const blocked = await db
        .prepare(
          `SELECT 1 FROM user_blocks
           WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)`
        )
        .bind(input.senderId, peer.user_id, peer.user_id, input.senderId)
        .first();
      if (blocked) {
        throw new AppError(403, 'USER_BLOCKED', 'Messaging is blocked between these accounts.');
      }
    }
  }

  const clientMsgId = (input.clientMessageId || generateId('cmsg')).slice(0, 80);

  // Idempotency check
  const existingRow = await db
    .prepare(
      `SELECT
         m.*,
         u.username as sender_username, u.display_name as sender_display_name, u.avatar_url as sender_avatar_url,
         a.file_name as att_file_name, a.mime_type as att_mime_type, a.size_bytes as att_size_bytes,
         a.duration_ms as att_duration_ms, a.width as att_width, a.height as att_height
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       LEFT JOIN attachments a ON a.id = m.attachment_id
       WHERE m.conversation_id = ? AND m.sender_id = ? AND m.client_message_id = ?`
    )
    .bind(input.conversationId, input.senderId, clientMsgId)
    .first<Record<string, unknown>>();

  const { results: memberRows } = await db
    .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?')
    .bind(input.conversationId)
    .all<{ user_id: string }>();
  const recipientIds = memberRows.map((m) => m.user_id).filter((id) => id !== input.senderId);

  if (existingRow) {
    const [hydrated] = await hydrateMessages(db, input.senderId, [existingRow]);
    return { message: hydrated, duplicate: true, recipientIds };
  }

  // Validate attachment ownership if attached
  let msgType: MessageType = input.type ?? 'text';
  if (input.attachmentId) {
    const att = await db
      .prepare('SELECT id, uploader_id, mime_type FROM attachments WHERE id = ?')
      .bind(input.attachmentId)
      .first<{ id: string; uploader_id: string; mime_type: string }>();
    if (!att || att.uploader_id !== input.senderId) {
      throw new AppError(403, 'FORBIDDEN_ATTACHMENT', 'Invalid or unauthorized attachment.');
    }
    if (msgType === 'text') {
      if (att.mime_type.startsWith('image/')) msgType = 'image';
      else if (att.mime_type.startsWith('video/')) msgType = 'video';
      else if (att.mime_type.startsWith('audio/')) msgType = 'audio';
      else msgType = 'document';
    }
  }

  const content = validateMessageContent(input.content ?? '', Boolean(input.attachmentId));
  const now = Date.now();
  const messageId = generateId('msg');

  // Monotonic sequence allocation
  const convRow = await db
    .prepare('UPDATE conversations SET last_seq = last_seq + 1 WHERE id = ? RETURNING last_seq')
    .bind(input.conversationId)
    .first<{ last_seq: number }>();

  const seq = convRow?.last_seq ?? 1;
  const preview =
    content ||
    (msgType === 'image'
      ? 'Photo'
      : msgType === 'video'
      ? 'Video'
      : msgType === 'voice'
      ? 'Voice message'
      : msgType === 'audio'
      ? 'Audio clip'
      : 'Attachment');

  const batchStatements = [
    db
      .prepare(
        `INSERT INTO messages (
          id, conversation_id, sender_id, client_message_id, seq, type, content,
          reply_to_id, forwarded_from_id, attachment_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        messageId,
        input.conversationId,
        input.senderId,
        clientMsgId,
        seq,
        msgType,
        content,
        input.replyToId ?? null,
        input.forwardedFromId ?? null,
        input.attachmentId ?? null,
        now,
        now
      ),
    db
      .prepare(
        `UPDATE conversations
         SET last_message_id = ?, last_message_preview = ?, last_message_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .bind(messageId, preview.slice(0, 140), now, now, input.conversationId),
    db
      .prepare(
        `UPDATE conversation_members
         SET last_read_seq = CASE WHEN last_read_seq < ? THEN ? ELSE last_read_seq END,
             hidden_at = NULL
         WHERE conversation_id = ? AND user_id = ?`
      )
      .bind(seq, seq, input.conversationId, input.senderId),
    db
      .prepare(
        `UPDATE conversation_members
         SET unread_count = unread_count + 1, hidden_at = NULL
         WHERE conversation_id = ? AND user_id != ?`
      )
      .bind(input.conversationId, input.senderId),
  ];

  for (const rid of recipientIds) {
    batchStatements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO message_receipts (message_id, user_id, status, updated_at)
           VALUES (?, ?, 'sent', ?)`
        )
        .bind(messageId, rid, now)
    );
  }

  await db.batch(batchStatements);

  const inserted = await db
    .prepare(
      `SELECT
         m.*,
         u.username as sender_username, u.display_name as sender_display_name, u.avatar_url as sender_avatar_url,
         a.file_name as att_file_name, a.mime_type as att_mime_type, a.size_bytes as att_size_bytes,
         a.duration_ms as att_duration_ms, a.width as att_width, a.height as att_height
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       LEFT JOIN attachments a ON a.id = m.attachment_id
       WHERE m.id = ?`
    )
    .bind(messageId)
    .first<Record<string, unknown>>();

  const [hydrated] = await hydrateMessages(db, input.senderId, [inserted!]);
  return { message: hydrated, duplicate: false, recipientIds };
}

export async function markConversationRead(
  db: D1LikeDatabase,
  conversationId: string,
  userId: string,
  upToSeq?: number
): Promise<{ lastReadSeq: number; updatedMessageIds: string[] }> {
  await assertConversationMember(db, conversationId, userId);

  const conv = await db
    .prepare('SELECT last_seq FROM conversations WHERE id = ?')
    .bind(conversationId)
    .first<{ last_seq: number }>();
  const targetSeq = upToSeq !== undefined ? Math.min(upToSeq, conv?.last_seq ?? 0) : conv?.last_seq ?? 0;

  const settings = await db
    .prepare('SELECT read_receipts_enabled FROM user_settings WHERE user_id = ?')
    .bind(userId)
    .first<{ read_receipts_enabled: number }>();
  const allowReceipts = settings ? Boolean(settings.read_receipts_enabled) : true;

  const now = Date.now();
  await db
    .prepare(
      `UPDATE conversation_members
       SET unread_count = 0,
           last_read_seq = CASE WHEN last_read_seq < ? THEN ? ELSE last_read_seq END
       WHERE conversation_id = ? AND user_id = ?`
    )
    .bind(targetSeq, targetSeq, conversationId, userId)
    .run();

  if (!allowReceipts) {
    return { lastReadSeq: targetSeq, updatedMessageIds: [] };
  }

  const { results: unreadMsgs } = await db
    .prepare(
      `SELECT m.id
       FROM messages m
       LEFT JOIN message_receipts r ON r.message_id = m.id AND r.user_id = ?
       WHERE m.conversation_id = ? AND m.seq <= ? AND m.sender_id != ?
         AND (r.status IS NULL OR r.status != 'read')`
    )
    .bind(userId, conversationId, targetSeq, userId)
    .all<{ id: string }>();

  if (unreadMsgs.length > 0) {
    await db.batch(
      unreadMsgs.map((m) =>
        db
          .prepare(
            `INSERT INTO message_receipts (message_id, user_id, status, updated_at)
             VALUES (?, ?, 'read', ?)
             ON CONFLICT(message_id, user_id) DO UPDATE SET status = 'read', updated_at = excluded.updated_at`
          )
          .bind(m.id, userId, now)
      )
    );
  }

  return {
    lastReadSeq: targetSeq,
    updatedMessageIds: unreadMsgs.map((m) => m.id),
  };
}

export async function editMessage(
  db: D1LikeDatabase,
  messageId: string,
  userId: string,
  newContent: string
): Promise<MessageRecord> {
  const clean = validateMessageContent(newContent, false);
  const existing = await db
    .prepare('SELECT id, conversation_id, sender_id, deleted_for_everyone FROM messages WHERE id = ?')
    .bind(messageId)
    .first<{ id: string; conversation_id: string; sender_id: string; deleted_for_everyone: number }>();

  if (!existing) throw new AppError(404, 'MESSAGE_NOT_FOUND', 'Message not found.');
  if (existing.sender_id !== userId) throw new AppError(403, 'FORBIDDEN', 'You can only edit your own messages.');
  if (existing.deleted_for_everyone) throw new AppError(400, 'MESSAGE_DELETED', 'Cannot edit a deleted message.');

  const now = Date.now();
  await db
    .prepare('UPDATE messages SET content = ?, is_edited = 1, edited_at = ?, updated_at = ? WHERE id = ?')
    .bind(clean, now, now, messageId)
    .run();

  // Refresh conversation preview if this was the latest message
  await db
    .prepare(
      `UPDATE conversations SET last_message_preview = ?, updated_at = ?
       WHERE id = ? AND last_message_id = ?`
    )
    .bind(clean.slice(0, 140), now, existing.conversation_id, messageId)
    .run();

  const updated = await db
    .prepare(
      `SELECT m.*, u.username as sender_username, u.display_name as sender_display_name, u.avatar_url as sender_avatar_url,
              a.file_name as att_file_name, a.mime_type as att_mime_type, a.size_bytes as att_size_bytes,
              a.duration_ms as att_duration_ms, a.width as att_width, a.height as att_height
       FROM messages m JOIN users u ON u.id = m.sender_id LEFT JOIN attachments a ON a.id = m.attachment_id
       WHERE m.id = ?`
    )
    .bind(messageId)
    .first<Record<string, unknown>>();

  const [hydrated] = await hydrateMessages(db, userId, [updated!]);
  return hydrated;
}

export async function deleteMessage(
  db: D1LikeDatabase,
  messageId: string,
  userId: string,
  forEveryone: boolean
): Promise<{ conversationId: string; forEveryone: boolean }> {
  const existing = await db
    .prepare('SELECT id, conversation_id, sender_id FROM messages WHERE id = ?')
    .bind(messageId)
    .first<{ id: string; conversation_id: string; sender_id: string }>();

  if (!existing) throw new AppError(404, 'MESSAGE_NOT_FOUND', 'Message not found.');
  await assertConversationMember(db, existing.conversation_id, userId);

  const now = Date.now();
  if (forEveryone) {
    if (existing.sender_id !== userId) {
      throw new AppError(403, 'FORBIDDEN', 'Only the sender can delete a message for everyone.');
    }
    await db
      .prepare(
        `UPDATE messages SET deleted_for_everyone = 1, deleted_at = ?, content = '', updated_at = ? WHERE id = ?`
      )
      .bind(now, now, messageId)
      .run();

    await db
      .prepare(
        `UPDATE conversations SET last_message_preview = 'Message deleted', updated_at = ?
         WHERE id = ? AND last_message_id = ?`
      )
      .bind(now, existing.conversation_id, messageId)
      .run();
  } else {
    await db
      .prepare('INSERT OR IGNORE INTO message_hidden (message_id, user_id, hidden_at) VALUES (?, ?, ?)')
      .bind(messageId, userId, now)
      .run();
  }

  return { conversationId: existing.conversation_id, forEveryone };
}

export async function toggleReaction(
  db: D1LikeDatabase,
  messageId: string,
  userId: string,
  emoji: string
): Promise<{ conversationId: string; reactions: ReactionSummary[] }> {
  const cleanEmoji = emoji.trim().slice(0, 12);
  if (!cleanEmoji) throw new AppError(400, 'INVALID_EMOJI', 'Emoji is required.');

  const msg = await db
    .prepare('SELECT id, conversation_id FROM messages WHERE id = ?')
    .bind(messageId)
    .first<{ id: string; conversation_id: string }>();
  if (!msg) throw new AppError(404, 'MESSAGE_NOT_FOUND', 'Message not found.');
  await assertConversationMember(db, msg.conversation_id, userId);

  const existing = await db
    .prepare('SELECT id FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
    .bind(messageId, userId, cleanEmoji)
    .first<{ id: string }>();

  if (existing) {
    await db.prepare('DELETE FROM message_reactions WHERE id = ?').bind(existing.id).run();
  } else {
    await db
      .prepare('INSERT INTO message_reactions (id, message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(generateId('rxn'), messageId, userId, cleanEmoji, Date.now())
      .run();
  }

  const { results } = await db
    .prepare('SELECT user_id, emoji FROM message_reactions WHERE message_id = ?')
    .bind(messageId)
    .all<{ user_id: string; emoji: string }>();

  const grouped = new Map<string, string[]>();
  for (const r of results) {
    const arr = grouped.get(r.emoji) ?? [];
    arr.push(r.user_id);
    grouped.set(r.emoji, arr);
  }

  const reactions: ReactionSummary[] = Array.from(grouped.entries()).map(([em, userIds]) => ({
    emoji: em,
    count: userIds.length,
    reactedByMe: userIds.includes(userId),
    userIds,
  }));

  return { conversationId: msg.conversation_id, reactions };
}

export async function toggleStarMessage(
  db: D1LikeDatabase,
  messageId: string,
  userId: string
): Promise<{ starred: boolean }> {
  const msg = await db
    .prepare('SELECT id, conversation_id FROM messages WHERE id = ?')
    .bind(messageId)
    .first<{ id: string; conversation_id: string }>();
  if (!msg) throw new AppError(404, 'MESSAGE_NOT_FOUND', 'Message not found.');
  await assertConversationMember(db, msg.conversation_id, userId);

  const existing = await db
    .prepare('SELECT 1 FROM message_starred WHERE message_id = ? AND user_id = ?')
    .bind(messageId, userId)
    .first();

  if (existing) {
    await db.prepare('DELETE FROM message_starred WHERE message_id = ? AND user_id = ?').bind(messageId, userId).run();
    return { starred: false };
  }
  await db
    .prepare('INSERT INTO message_starred (message_id, user_id, starred_at) VALUES (?, ?, ?)')
    .bind(messageId, userId, Date.now())
    .run();
  return { starred: true };
}

export async function togglePinMessage(
  db: D1LikeDatabase,
  messageId: string,
  userId: string
): Promise<{ conversationId: string; pinned: boolean }> {
  const msg = await db
    .prepare('SELECT id, conversation_id FROM messages WHERE id = ?')
    .bind(messageId)
    .first<{ id: string; conversation_id: string }>();
  if (!msg) throw new AppError(404, 'MESSAGE_NOT_FOUND', 'Message not found.');
  await assertConversationMember(db, msg.conversation_id, userId);

  const existing = await db
    .prepare('SELECT 1 FROM message_pinned WHERE conversation_id = ? AND message_id = ?')
    .bind(msg.conversation_id, messageId)
    .first();

  if (existing) {
    await db
      .prepare('DELETE FROM message_pinned WHERE conversation_id = ? AND message_id = ?')
      .bind(msg.conversation_id, messageId)
      .run();
    return { conversationId: msg.conversation_id, pinned: false };
  }
  await db
    .prepare('INSERT INTO message_pinned (conversation_id, message_id, pinned_by, pinned_at) VALUES (?, ?, ?, ?)')
    .bind(msg.conversation_id, messageId, userId, Date.now())
    .run();
  return { conversationId: msg.conversation_id, pinned: true };
}

export async function listStarredMessages(db: D1LikeDatabase, userId: string): Promise<MessageRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT m.*, u.username as sender_username, u.display_name as sender_display_name, u.avatar_url as sender_avatar_url,
              a.file_name as att_file_name, a.mime_type as att_mime_type, a.size_bytes as att_size_bytes,
              a.duration_ms as att_duration_ms, a.width as att_width, a.height as att_height
       FROM message_starred ms
       JOIN messages m ON m.id = ms.message_id
       JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
       JOIN users u ON u.id = m.sender_id
       LEFT JOIN attachments a ON a.id = m.attachment_id
       WHERE ms.user_id = ? AND m.deleted_for_everyone = 0
       ORDER BY ms.starred_at DESC
       LIMIT 60`
    )
    .bind(userId, userId)
    .all<Record<string, unknown>>();

  return hydrateMessages(db, userId, results);
}

export async function searchMessages(
  db: D1LikeDatabase,
  userId: string,
  query: string,
  conversationId?: string,
  limit = 30
): Promise<MessageRecord[]> {
  const clean = query.trim();
  if (clean.length < 2) return [];
  const capped = Math.min(Math.max(limit, 1), 50);

  const params: unknown[] = [userId, userId];
  let convClause = '';
  if (conversationId) {
    await assertConversationMember(db, conversationId, userId);
    convClause = 'AND m.conversation_id = ?';
    params.push(conversationId);
  }
  params.push(`%${clean.toLowerCase()}%`, capped);

  const { results } = await db
    .prepare(
      `SELECT m.*, u.username as sender_username, u.display_name as sender_display_name, u.avatar_url as sender_avatar_url,
              a.file_name as att_file_name, a.mime_type as att_mime_type, a.size_bytes as att_size_bytes,
              a.duration_ms as att_duration_ms, a.width as att_width, a.height as att_height
       FROM messages m
       JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
       JOIN users u ON u.id = m.sender_id
       LEFT JOIN attachments a ON a.id = m.attachment_id
       LEFT JOIN message_hidden mh ON mh.message_id = m.id AND mh.user_id = ?
       WHERE m.deleted_for_everyone = 0
         AND m.seq > cm.cleared_before_seq
         AND mh.message_id IS NULL
         ${convClause}
         AND LOWER(m.content) LIKE ?
       ORDER BY m.created_at DESC
       LIMIT ?`
    )
    .bind(...params)
    .all<Record<string, unknown>>();

  return hydrateMessages(db, userId, results);
}

export async function updateConversationMemberState(
  db: D1LikeDatabase,
  conversationId: string,
  userId: string,
  action: {
    mutedUntil?: number | null;
    isArchived?: boolean;
    clearChat?: boolean;
    deleteForMe?: boolean;
  }
): Promise<void> {
  await assertConversationMember(db, conversationId, userId);

  if (action.clearChat) {
    const conv = await db
      .prepare('SELECT last_seq FROM conversations WHERE id = ?')
      .bind(conversationId)
      .first<{ last_seq: number }>();
    await db
      .prepare(
        `UPDATE conversation_members
         SET cleared_before_seq = ?, unread_count = 0, last_read_seq = ?
         WHERE conversation_id = ? AND user_id = ?`
      )
      .bind(conv?.last_seq ?? 0, conv?.last_seq ?? 0, conversationId, userId)
      .run();
  }

  if (action.deleteForMe) {
    const conv = await db
      .prepare('SELECT last_seq FROM conversations WHERE id = ?')
      .bind(conversationId)
      .first<{ last_seq: number }>();
    await db
      .prepare(
        `UPDATE conversation_members
         SET hidden_at = ?, cleared_before_seq = ?, unread_count = 0
         WHERE conversation_id = ? AND user_id = ?`
      )
      .bind(Date.now(), conv?.last_seq ?? 0, conversationId, userId)
      .run();
    return;
  }

  if (action.mutedUntil !== undefined) {
    await db
      .prepare('UPDATE conversation_members SET muted_until = ? WHERE conversation_id = ? AND user_id = ?')
      .bind(action.mutedUntil, conversationId, userId)
      .run();
  }

  if (action.isArchived !== undefined) {
    await db
      .prepare('UPDATE conversation_members SET is_archived = ? WHERE conversation_id = ? AND user_id = ?')
      .bind(action.isArchived ? 1 : 0, conversationId, userId)
      .run();
  }
}
