import type { D1LikeDatabase } from '../db/types';
import { generateId } from '../core/crypto';
import { AppError, getRecentDiagnostics } from '../core/errors';
import type {
  AdminDashboardStats,
  AdminRole,
  AttachmentInfo,
  AuditLogRecord,
  CallRecord,
  CallStatus,
  CallType,
  NotificationItem,
  PublicUser,
  ReportRecord,
  SystemAnnouncement,
} from '../../shared/types';
import { assertConversationMember } from './messagingService';

export async function createAttachmentRecord(
  db: D1LikeDatabase,
  input: {
    id: string;
    uploaderId: string;
    conversationId?: string | null;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    storageDriver: 'local' | 'r2';
    storageKey: string;
    durationMs?: number | null;
  }
): Promise<AttachmentInfo> {
  if (input.conversationId) {
    await assertConversationMember(db, input.conversationId, input.uploaderId);
  }
  await db
    .prepare(
      `INSERT INTO attachments (
        id, uploader_id, conversation_id, file_name, mime_type, size_bytes, storage_driver, storage_key, duration_ms, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      input.id,
      input.uploaderId,
      input.conversationId ?? null,
      input.fileName,
      input.mimeType,
      input.sizeBytes,
      input.storageDriver,
      input.storageKey,
      input.durationMs ?? null,
      Date.now()
    )
    .run();

  return {
    id: input.id,
    fileName: input.fileName,
    mimeType: input.mimeType,
    sizeBytes: input.sizeBytes,
    durationMs: input.durationMs ?? null,
    url: `/api/attachments/${input.id}`,
  };
}

export async function authorizeAttachmentAccess(
  db: D1LikeDatabase,
  attachmentId: string,
  requesterId: string
): Promise<{
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageDriver: 'local' | 'r2';
  storageKey: string;
}> {
  const att = await db
    .prepare('SELECT * FROM attachments WHERE id = ?')
    .bind(attachmentId)
    .first<Record<string, unknown>>();

  if (!att) {
    throw new AppError(404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found.');
  }

  const uploaderId = String(att.uploader_id);
  const convId = att.conversation_id ? String(att.conversation_id) : null;

  if (uploaderId !== requesterId) {
    if (convId) {
      await assertConversationMember(db, convId, requesterId);
    } else {
      // Check if attached to a message in a conversation requester belongs to
      const memberMsg = await db
        .prepare(
          `SELECT 1 FROM messages m
           JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
           WHERE m.attachment_id = ?`
        )
        .bind(requesterId, attachmentId)
        .first();
      if (!memberMsg) {
        throw new AppError(403, 'FORBIDDEN_ATTACHMENT', 'You do not have permission to access this file.');
      }
    }
  }

  return {
    id: String(att.id),
    fileName: String(att.file_name),
    mimeType: String(att.mime_type),
    sizeBytes: Number(att.size_bytes),
    storageDriver: att.storage_driver as 'local' | 'r2',
    storageKey: String(att.storage_key),
  };
}

export async function createNotification(
  db: D1LikeDatabase,
  input: {
    userId: string;
    type: NotificationItem['type'];
    title: string;
    body: string;
    conversationId?: string | null;
    actorId?: string | null;
  }
): Promise<NotificationItem> {
  const id = generateId('ntf');
  const createdAt = Date.now();
  await db
    .prepare(
      `INSERT INTO notifications (id, user_id, type, title, body, conversation_id, actor_id, is_read, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
    )
    .bind(id, input.userId, input.type, input.title, input.body, input.conversationId ?? null, input.actorId ?? null, createdAt)
    .run();

  return {
    id,
    type: input.type,
    title: input.title,
    body: input.body,
    conversationId: input.conversationId ?? null,
    actorId: input.actorId ?? null,
    isRead: false,
    createdAt,
  };
}

export async function listNotifications(db: D1LikeDatabase, userId: string): Promise<NotificationItem[]> {
  const { results } = await db
    .prepare(
      `SELECT id, type, title, body, conversation_id, actor_id, is_read, created_at
       FROM notifications
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 50`
    )
    .bind(userId)
    .all<Record<string, unknown>>();

  return results.map((r) => ({
    id: String(r.id),
    type: r.type as NotificationItem['type'],
    title: String(r.title),
    body: String(r.body),
    conversationId: r.conversation_id ? String(r.conversation_id) : null,
    actorId: r.actor_id ? String(r.actor_id) : null,
    isRead: Boolean(r.is_read),
    createdAt: Number(r.created_at),
  }));
}

export async function markNotificationsRead(
  db: D1LikeDatabase,
  userId: string,
  notificationId?: string
): Promise<void> {
  if (notificationId) {
    await db
      .prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?')
      .bind(notificationId, userId)
      .run();
  } else {
    await db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').bind(userId).run();
  }
}

export async function savePushSubscription(
  db: D1LikeDatabase,
  userId: string,
  input: { endpoint: string; p256dh?: string; auth?: string; userAgent?: string }
): Promise<void> {
  if (!input.endpoint) throw new AppError(400, 'INVALID_ENDPOINT', 'Subscription endpoint is required.');
  await db
    .prepare(
      `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`
    )
    .bind(generateId('push'), userId, input.endpoint, input.p256dh ?? '', input.auth ?? '', input.userAgent ?? '', Date.now())
    .run();
}

export async function createCallRecord(
  db: D1LikeDatabase,
  input: {
    callId?: string;
    conversationId: string;
    callerId: string;
    calleeId: string;
    callType: CallType;
  }
): Promise<CallRecord> {
  await assertConversationMember(db, input.conversationId, input.callerId);
  const now = Date.now();
  const id = input.callId ?? generateId('call');

  await db.batch([
    db
      .prepare(
        `INSERT INTO calls (id, conversation_id, caller_id, callee_id, call_type, status, started_at, duration_sec)
         VALUES (?, ?, ?, ?, ?, 'ringing', ?, 0)`
      )
      .bind(id, input.conversationId, input.callerId, input.calleeId, input.callType, now),
    db
      .prepare(
        `INSERT OR IGNORE INTO call_participants (call_id, user_id, joined_at, muted, video_enabled)
         VALUES (?, ?, ?, 0, ?)`
      )
      .bind(id, input.callerId, now, input.callType === 'video' ? 1 : 0),
  ]);

  const peer = await db
    .prepare('SELECT username, display_name, avatar_url FROM users WHERE id = ?')
    .bind(input.calleeId)
    .first<Record<string, unknown>>();

  return {
    id,
    conversationId: input.conversationId,
    callerId: input.callerId,
    calleeId: input.calleeId,
    peerName: peer ? String(peer.display_name) : 'Contact',
    peerUsername: peer ? String(peer.username) : 'user',
    peerAvatarUrl: peer?.avatar_url ? String(peer.avatar_url) : null,
    direction: 'outgoing',
    callType: input.callType,
    status: 'ringing',
    startedAt: now,
    answeredAt: null,
    endedAt: null,
    durationSec: 0,
  };
}

export async function updateCallStatus(
  db: D1LikeDatabase,
  callId: string,
  userId: string,
  status: CallStatus
): Promise<void> {
  const row = await db
    .prepare('SELECT caller_id, callee_id, started_at, answered_at FROM calls WHERE id = ?')
    .bind(callId)
    .first<{ caller_id: string; callee_id: string; started_at: number; answered_at: number | null }>();
  if (!row) return;
  if (row.caller_id !== userId && row.callee_id !== userId) {
    throw new AppError(403, 'FORBIDDEN_CALL', 'Not a participant of this call.');
  }

  const now = Date.now();
  if (status === 'active') {
    await db.batch([
      db.prepare('UPDATE calls SET status = ?, answered_at = ? WHERE id = ?').bind('active', now, callId),
      db
        .prepare(
          `INSERT OR IGNORE INTO call_participants (call_id, user_id, joined_at, muted, video_enabled)
           VALUES (?, ?, ?, 0, 1)`
        )
        .bind(callId, userId, now),
    ]);
    return;
  }

  const durationSec =
    row.answered_at && (status === 'ended' || status === 'missed' || status === 'rejected')
      ? Math.max(0, Math.round((now - row.answered_at) / 1000))
      : 0;

  await db
    .prepare('UPDATE calls SET status = ?, ended_at = ?, duration_sec = ? WHERE id = ?')
    .bind(status, now, durationSec, callId)
    .run();
}

export async function listCallHistory(db: D1LikeDatabase, userId: string): Promise<CallRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT c.*,
              CASE WHEN c.caller_id = ? THEN u2.display_name ELSE u1.display_name END as peer_name,
              CASE WHEN c.caller_id = ? THEN u2.username ELSE u1.username END as peer_username,
              CASE WHEN c.caller_id = ? THEN u2.avatar_url ELSE u1.avatar_url END as peer_avatar
       FROM calls c
       JOIN users u1 ON u1.id = c.caller_id
       JOIN users u2 ON u2.id = c.callee_id
       WHERE c.caller_id = ? OR c.callee_id = ?
       ORDER BY c.started_at DESC
       LIMIT 50`
    )
    .bind(userId, userId, userId, userId, userId)
    .all<Record<string, unknown>>();

  return results.map((r) => ({
    id: String(r.id),
    conversationId: String(r.conversation_id),
    callerId: String(r.caller_id),
    calleeId: String(r.callee_id),
    peerName: String(r.peer_name),
    peerUsername: String(r.peer_username),
    peerAvatarUrl: r.peer_avatar ? String(r.peer_avatar) : null,
    direction: String(r.caller_id) === userId ? 'outgoing' : 'incoming',
    callType: r.call_type as CallType,
    status: r.status as CallStatus,
    startedAt: Number(r.started_at),
    answeredAt: r.answered_at ? Number(r.answered_at) : null,
    endedAt: r.ended_at ? Number(r.ended_at) : null,
    durationSec: Number(r.duration_sec ?? 0),
  }));
}

export async function submitReport(
  db: D1LikeDatabase,
  reporterId: string,
  input: { targetUserId?: string; conversationId?: string; messageId?: string; reason: string }
): Promise<{ id: string }> {
  const reason = (input.reason ?? '').trim().slice(0, 500);
  if (reason.length < 4) {
    throw new AppError(400, 'INVALID_REASON', 'Please describe the reason for the report.');
  }
  const id = generateId('rpt');
  const now = Date.now();
  await db
    .prepare(
      `INSERT INTO user_reports (id, reporter_id, target_user_id, conversation_id, message_id, reason, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?)`
    )
    .bind(
      id,
      reporterId,
      input.targetUserId ?? null,
      input.conversationId ?? null,
      input.messageId ?? null,
      reason,
      now,
      now
    )
    .run();
  return { id };
}

export async function getAdminClaimStatus(
  db: D1LikeDatabase,
  configuredClaimCode?: string
): Promise<{ hasAdmin: boolean; requiresClaimCode: boolean }> {
  const row = await db.prepare('SELECT COUNT(*) as cnt FROM admin_roles').first<{ cnt: number }>();
  return {
    hasAdmin: Boolean(row && row.cnt > 0),
    requiresClaimCode: Boolean(configuredClaimCode && configuredClaimCode.trim().length > 0),
  };
}

export async function claimInitialAdmin(
  db: D1LikeDatabase,
  userId: string,
  providedCode: string | undefined,
  configuredClaimCode: string | undefined,
  requestId: string
): Promise<AdminRole> {
  const existing = await db.prepare('SELECT COUNT(*) as cnt FROM admin_roles').first<{ cnt: number }>();
  if (existing && existing.cnt > 0) {
    throw new AppError(403, 'ADMIN_ALREADY_CLAIMED', 'An administrator already exists for this workspace.');
  }

  if (configuredClaimCode && configuredClaimCode.trim().length > 0) {
    if (!providedCode || providedCode.trim() !== configuredClaimCode.trim()) {
      throw new AppError(403, 'INVALID_CLAIM_CODE', 'Invalid administrator claim passcode.');
    }
  }

  const now = Date.now();
  await db.batch([
    db
      .prepare('INSERT INTO admin_roles (user_id, role, granted_by, created_at) VALUES (?, ?, ?, ?)')
      .bind(userId, 'super_admin', userId, now),
    db
      .prepare(
        `INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, details_json, request_id, created_at)
         VALUES (?, ?, 'admin.claimed', 'user', ?, ?, ?, ?)`
      )
      .bind(generateId('aud'), userId, userId, JSON.stringify({ role: 'super_admin' }), requestId, now),
  ]);

  return 'super_admin';
}

export async function recordAuditLog(
  db: D1LikeDatabase,
  input: {
    actorId: string;
    action: string;
    targetType: string;
    targetId?: string | null;
    details?: Record<string, unknown>;
    requestId?: string;
  }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, details_json, request_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      generateId('aud'),
      input.actorId,
      input.action,
      input.targetType,
      input.targetId ?? null,
      input.details ? JSON.stringify(input.details) : null,
      input.requestId ?? null,
      Date.now()
    )
    .run();
}

export async function getAdminOverview(db: D1LikeDatabase): Promise<{
  stats: AdminDashboardStats;
  users: PublicUser[];
  reports: ReportRecord[];
  auditLogs: AuditLogRecord[];
  announcements: SystemAnnouncement[];
  workerErrors: ReturnType<typeof getRecentDiagnostics>;
}> {
  const since24h = Date.now() - 86_400_000;
  const [
    userCounts,
    convCounts,
    msgCounts,
    attCounts,
    reportCount,
    annCount,
    usersRes,
    reportsRes,
    auditRes,
    annRes,
  ] = await Promise.all([
    db
      .prepare(
        `SELECT
           COUNT(*) as total,
           SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as active,
           SUM(CASE WHEN is_online = 1 THEN 1 ELSE 0 END) as online,
           SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END) as suspended
         FROM users`
      )
      .first<Record<string, number>>(),
    db
      .prepare(
        `SELECT COUNT(*) as total, SUM(CASE WHEN type = 'group' THEN 1 ELSE 0 END) as groups FROM conversations`
      )
      .first<Record<string, number>>(),
    db
      .prepare(
        `SELECT COUNT(*) as total, SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) as last24h FROM messages`
      )
      .bind(since24h)
      .first<Record<string, number>>(),
    db
      .prepare('SELECT COUNT(*) as total, COALESCE(SUM(size_bytes), 0) as bytes FROM attachments')
      .first<Record<string, number>>(),
    db
      .prepare("SELECT COUNT(*) as cnt FROM user_reports WHERE status = 'open'")
      .first<{ cnt: number }>(),
    db
      .prepare('SELECT COUNT(*) as cnt FROM system_announcements WHERE active = 1')
      .first<{ cnt: number }>(),
    db
      .prepare(
        `SELECT u.*, a.role as admin_role FROM users u
         LEFT JOIN admin_roles a ON a.user_id = u.id
         ORDER BY u.created_at DESC LIMIT 100`
      )
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT r.*, u1.username as reporter_username, u2.username as target_username
         FROM user_reports r
         JOIN users u1 ON u1.id = r.reporter_id
         LEFT JOIN users u2 ON u2.id = r.target_user_id
         ORDER BY r.created_at DESC LIMIT 50`
      )
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT al.*, u.username as actor_username
         FROM audit_logs al
         LEFT JOIN users u ON u.id = al.actor_id
         ORDER BY al.created_at DESC LIMIT 60`
      )
      .all<Record<string, unknown>>(),
    db
      .prepare('SELECT * FROM system_announcements ORDER BY created_at DESC LIMIT 20')
      .all<Record<string, unknown>>(),
  ]);

  return {
    stats: {
      totalUsers: Number(userCounts?.total ?? 0),
      activeUsers: Number(userCounts?.active ?? 0),
      onlineUsers: Number(userCounts?.online ?? 0),
      suspendedUsers: Number(userCounts?.suspended ?? 0),
      totalConversations: Number(convCounts?.total ?? 0),
      totalGroups: Number(convCounts?.groups ?? 0),
      totalMessages: Number(msgCounts?.total ?? 0),
      messagesLast24h: Number(msgCounts?.last24h ?? 0),
      totalAttachments: Number(attCounts?.total ?? 0),
      storageBytes: Number(attCounts?.bytes ?? 0),
      openReports: Number(reportCount?.cnt ?? 0),
      activeAnnouncements: Number(annCount?.cnt ?? 0),
    },
    users: usersRes.results.map((r) => ({
      id: String(r.id),
      username: String(r.username),
      displayName: String(r.display_name),
      avatarUrl: r.avatar_url ? String(r.avatar_url) : null,
      bio: String(r.bio ?? ''),
      isOnline: Boolean(r.is_online),
      lastSeenAt: r.last_seen_at ? Number(r.last_seen_at) : null,
      status: r.status as 'active' | 'suspended',
      createdAt: Number(r.created_at),
      adminRole: (r.admin_role as AdminRole | null) ?? null,
    })),
    reports: reportsRes.results.map((r) => ({
      id: String(r.id),
      reporterUsername: String(r.reporter_username),
      targetUsername: r.target_username ? String(r.target_username) : null,
      targetUserId: r.target_user_id ? String(r.target_user_id) : null,
      conversationId: r.conversation_id ? String(r.conversation_id) : null,
      messageId: r.message_id ? String(r.message_id) : null,
      reason: String(r.reason),
      status: r.status as ReportRecord['status'],
      resolutionNote: r.resolution_note ? String(r.resolution_note) : null,
      createdAt: Number(r.created_at),
    })),
    auditLogs: auditRes.results.map((r) => ({
      id: String(r.id),
      actorId: r.actor_id ? String(r.actor_id) : null,
      actorUsername: r.actor_username ? String(r.actor_username) : null,
      action: String(r.action),
      targetType: String(r.target_type),
      targetId: r.target_id ? String(r.target_id) : null,
      detailsJson: r.details_json ? String(r.details_json) : null,
      requestId: r.request_id ? String(r.request_id) : null,
      createdAt: Number(r.created_at),
    })),
    announcements: annRes.results.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      body: String(r.body),
      createdBy: String(r.created_by),
      active: Boolean(r.active),
      createdAt: Number(r.created_at),
    })),
    workerErrors: getRecentDiagnostics().filter((d) => d.status >= 500),
  };
}

export async function adminModerateUser(
  db: D1LikeDatabase,
  adminId: string,
  targetUserId: string,
  suspend: boolean,
  reason?: string,
  requestId?: string
): Promise<void> {
  if (adminId === targetUserId) {
    throw new AppError(400, 'CANNOT_SUSPEND_SELF', 'Administrators cannot suspend their own account.');
  }
  const now = Date.now();
  if (suspend) {
    await db.batch([
      db
        .prepare("UPDATE users SET status = 'suspended', suspended_reason = ?, is_online = 0, updated_at = ? WHERE id = ?")
        .bind((reason ?? 'Policy violation').slice(0, 200), now, targetUserId),
      db
        .prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
        .bind(now, targetUserId),
    ]);
  } else {
    await db
      .prepare("UPDATE users SET status = 'active', suspended_reason = NULL, updated_at = ? WHERE id = ?")
      .bind(now, targetUserId)
      .run();
  }

  await recordAuditLog(db, {
    actorId: adminId,
    action: suspend ? 'user.suspended' : 'user.restored',
    targetType: 'user',
    targetId: targetUserId,
    details: { reason: reason ?? null },
    requestId,
  });
}

export async function adminUpdateReport(
  db: D1LikeDatabase,
  adminId: string,
  reportId: string,
  status: 'reviewed' | 'resolved' | 'dismissed',
  note?: string,
  requestId?: string
): Promise<void> {
  await db
    .prepare(
      'UPDATE user_reports SET status = ?, reviewed_by = ?, resolution_note = ?, updated_at = ? WHERE id = ?'
    )
    .bind(status, adminId, (note ?? '').slice(0, 300), Date.now(), reportId)
    .run();

  await recordAuditLog(db, {
    actorId: adminId,
    action: `report.${status}`,
    targetType: 'report',
    targetId: reportId,
    details: { note: note ?? null },
    requestId,
  });
}

export async function adminCreateAnnouncement(
  db: D1LikeDatabase,
  adminId: string,
  title: string,
  body: string,
  requestId?: string
): Promise<SystemAnnouncement> {
  const cleanTitle = title.trim().slice(0, 120);
  const cleanBody = body.trim().slice(0, 600);
  if (!cleanTitle || !cleanBody) {
    throw new AppError(400, 'INVALID_ANNOUNCEMENT', 'Title and body are required.');
  }
  const id = generateId('ann');
  const now = Date.now();
  await db
    .prepare('INSERT INTO system_announcements (id, title, body, created_by, active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
    .bind(id, cleanTitle, cleanBody, adminId, now)
    .run();

  await recordAuditLog(db, {
    actorId: adminId,
    action: 'announcement.created',
    targetType: 'announcement',
    targetId: id,
    details: { title: cleanTitle },
    requestId,
  });

  return { id, title: cleanTitle, body: cleanBody, createdBy: adminId, active: true, createdAt: now };
}
