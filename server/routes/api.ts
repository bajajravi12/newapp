import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import type { D1LikeDatabase } from '../db/client';
import type { RealtimeHub } from '../realtime/hub';
import { createRequestId, classifyError, recordDiagnostic, AppError } from '../core/errors';
import { generateId } from '../core/crypto';
import { MAX_ATTACHMENT_BYTES, validateAttachmentUpload } from '../core/validation';
import * as authService from '../services/authService';
import * as msgService from '../services/messagingService';
import * as groupService from '../services/groupService';
import * as mcaService from '../services/mediaCallsAdminService';

const SESSION_COOKIE_NAME = 'aarvi_session';

interface RequestWithAuth extends Request {
  requestId?: string;
  auth?: authService.AuthenticatedContext;
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    out[key] = decodeURIComponent(val);
  }
  return out;
}

export function extractTokenFromRequest(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE_NAME] ?? null;
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${7 * 24 * 60 * 60}`,
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isHttps) {
    parts.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isHttps) {
    parts.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function createApiRouter(options: {
  db: D1LikeDatabase;
  hub: RealtimeHub;
  uploadsDir: string;
}) {
  const { db, hub, uploadsDir } = options;
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_ATTACHMENT_BYTES },
  });

  const router = express.Router();

  // Security headers & request ID tracking
  router.use((req: RequestWithAuth, res: Response, next: NextFunction) => {
    const reqId = createRequestId();
    req.requestId = reqId;
    res.setHeader('X-Request-Id', reqId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    const start = Date.now();
    res.on('finish', () => {
      if (res.statusCode >= 500) {
        recordDiagnostic({
          requestId: reqId,
          route: req.path,
          method: req.method,
          category: 'http_5xx',
          status: res.statusCode,
          durationMs: Date.now() - start,
          message: `HTTP ${res.statusCode} on ${req.method} ${req.path}`,
        });
      }
    });
    next();
  });

  // Health endpoints
  router.get('/health', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const deep = req.query.deep === '1';
      if (!deep) {
        res.json({ ok: true, service: 'aarvi-live', timestamp: Date.now() });
        return;
      }
      const migRow = await db
        .prepare('SELECT COUNT(*) as cnt FROM schema_migrations')
        .first<{ cnt: number }>();
      const userRow = await db.prepare('SELECT COUNT(*) as cnt FROM users').first<{ cnt: number }>();
      res.json({
        ok: true,
        service: 'aarvi-live',
        database: 'connected',
        migrationsApplied: Number(migRow?.cnt ?? 0),
        userCount: Number(userRow?.cnt ?? 0),
        realtimeConnections: hub.getOnlineUserCount(),
        storageWritable: fs.existsSync(uploadsDir),
        timestamp: Date.now(),
      });
    } catch (err) {
      next(err);
    }
  });

  // Auth middleware
  const requireAuth = async (req: RequestWithAuth, _res: Response, next: NextFunction) => {
    try {
      const token = extractTokenFromRequest(req);
      if (!token) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required.');
      const ctx = await authService.verifySessionToken(db, token);
      if (!ctx) throw new AppError(401, 'SESSION_EXPIRED', 'Session is invalid or expired.');
      req.auth = ctx;
      next();
    } catch (err) {
      next(err);
    }
  };

  const requireAdmin = async (req: RequestWithAuth, _res: Response, next: NextFunction) => {
    if (!req.auth?.adminRole) {
      next(new AppError(403, 'ADMIN_REQUIRED', 'Administrator privileges are required.'));
      return;
    }
    next();
  };

  // --- Auth Routes ---
  router.post('/auth/register', async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const { username, displayName, password, confirmPassword, deviceName } = req.body ?? {};
      if (
        typeof confirmPassword !== 'string' ||
        typeof password !== 'string' ||
        confirmPassword !== password
      ) {
        throw new AppError(400, 'PASSWORD_MISMATCH', 'A matching confirm password is required.');
      }
      const result = await authService.registerUser(db, {
        username,
        displayName,
        password,
        deviceName,
        ipAddress: req.ip ?? '',
        userAgent: req.headers['user-agent'] ?? '',
      });
      setSessionCookie(req, res, result.token);
      res.status(201).json({
        user: result.user,
        token: result.token,
        sessionId: result.sessionId,
        recoveryKey: result.recoveryKey,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/login', async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const { username, password, deviceName } = req.body ?? {};
      const result = await authService.loginUser(db, {
        username,
        password,
        deviceName,
        ipAddress: req.ip ?? '',
        userAgent: req.headers['user-agent'] ?? '',
      });
      setSessionCookie(req, res, result.token);
      res.json({
        user: result.user,
        token: result.token,
        sessionId: result.sessionId,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/recover', async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const { username, recoveryKey, newPassword } = req.body ?? {};
      const result = await authService.recoverAccountPassword(db, {
        username,
        recoveryKey,
        newPassword,
        ipAddress: req.ip ?? '',
      });
      res.json({ ok: true, recoveryKey: result.recoveryKey });
    } catch (err) {
      next(err);
    }
  });

  router.get('/auth/me', async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const optional = req.query.optional === '1';
      const token = extractTokenFromRequest(req);
      if (!token) {
        if (optional) {
          res.json({ authenticated: false });
          return;
        }
        throw new AppError(401, 'UNAUTHORIZED', 'Authentication required.');
      }
      const ctx = await authService.verifySessionToken(db, token);
      if (!ctx) {
        if (optional) {
          res.json({ authenticated: false });
          return;
        }
        throw new AppError(401, 'SESSION_EXPIRED', 'Session is invalid or expired.');
      }
      const settings = await authService.getUserSettings(db, ctx.user.id);
      res.json({
        authenticated: true,
        user: ctx.user,
        sessionId: ctx.sessionId,
        token,
        settings,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/logout', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      await authService.revokeSession(db, req.auth!.sessionId, req.auth!.user.id);
      clearSessionCookie(req, res);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/logout-all', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      await authService.revokeAllSessions(db, req.auth!.user.id);
      hub.disconnectUser(req.auth!.user.id);
      clearSessionCookie(req, res);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/auth/sessions', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const sessions = await authService.listUserSessions(db, req.auth!.user.id, req.auth!.sessionId);
      res.json({ sessions });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/auth/sessions/:id', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      await authService.revokeSession(db, String(req.params.id), req.auth!.user.id);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/change-password', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const { currentPassword, newPassword } = req.body ?? {};
      await authService.changeUserPassword(db, req.auth!.user.id, currentPassword, newPassword);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/recovery-key/regenerate', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const recoveryKey = await authService.regenerateRecoveryKey(db, req.auth!.user.id);
      res.json({ recoveryKey });
    } catch (err) {
      next(err);
    }
  });

  // --- Profile, Settings & Users ---
  router.patch('/profile', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const user = await authService.updateProfile(db, req.auth!.user.id, req.body ?? {});
      res.json({ user });
    } catch (err) {
      next(err);
    }
  });

  router.get('/settings', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const settings = await authService.getUserSettings(db, req.auth!.user.id);
      res.json({ settings });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/settings', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const settings = await authService.updateUserSettings(db, req.auth!.user.id, req.body ?? {});
      res.json({ settings });
    } catch (err) {
      next(err);
    }
  });

  router.get('/users/search', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const q = String(req.query.q ?? '');
      const limit = Number(req.query.limit ?? 20);
      const users = await authService.searchUsers(db, req.auth!.user.id, q, limit);
      res.json({ users });
    } catch (err) {
      next(err);
    }
  });

  router.get('/blocks', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const blocked = await authService.getBlockedUsers(db, req.auth!.user.id);
      res.json({ blocked });
    } catch (err) {
      next(err);
    }
  });

  router.post('/blocks', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const { targetUserId } = req.body ?? {};
      await authService.toggleBlockUser(db, req.auth!.user.id, String(targetUserId), true);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/blocks/:userId', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      await authService.toggleBlockUser(db, req.auth!.user.id, String(req.params.userId), false);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // --- Conversations & Messaging ---
  router.get('/conversations', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const archived = req.query.archived === '1';
      const conversations = await msgService.listConversations(db, req.auth!.user.id, { archived });
      res.json({ conversations });
    } catch (err) {
      next(err);
    }
  });

  router.post('/conversations/direct', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const { targetUserId } = req.body ?? {};
      const conversation = await msgService.getOrCreateDirectConversation(
        db,
        req.auth!.user.id,
        String(targetUserId)
      );
      res.json({ conversation });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/conversations/:id', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      if (req.body && req.body.clearChat) {
        throw new AppError(403, 'CLEAR_CHAT_DISABLED', 'Clearing chat history is not permitted.');
      }
      await msgService.updateConversationMemberState(db, String(req.params.id), req.auth!.user.id, req.body ?? {});
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/conversations/:id/messages', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const beforeSeq = req.query.beforeSeq !== undefined ? Number(req.query.beforeSeq) : undefined;
      const afterSeq = req.query.afterSeq !== undefined ? Number(req.query.afterSeq) : undefined;
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : 40;
      const result = await msgService.listConversationMessages(db, String(req.params.id), req.auth!.user.id, {
        beforeSeq,
        afterSeq,
        limit,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/conversations/:id/messages', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const convId = String(req.params.id);
      const { clientMessageId, type, content, replyToId, forwardedFromId, attachmentId } = req.body ?? {};
      const { message, duplicate, recipientIds } = await msgService.sendMessage(db, {
        conversationId: convId,
        senderId: req.auth!.user.id,
        clientMessageId,
        type,
        content,
        replyToId,
        forwardedFromId,
        attachmentId,
      });

      if (!duplicate) {
        hub.broadcastToUsers([req.auth!.user.id, ...recipientIds], {
          type: 'message:new',
          conversationId: convId,
          message,
        });
        // Create persistent notification for recipients (unless muted)
        for (const rid of recipientIds) {
          const notif = await mcaService.createNotification(db, {
            userId: rid,
            type: 'message',
            title: req.auth!.user.displayName,
            body: message.content || 'Sent an attachment',
            conversationId: convId,
            actorId: req.auth!.user.id,
          });
          hub.broadcastToUsers([rid], { type: 'notification:new', notification: notif });
        }
      }

      res.status(duplicate ? 200 : 201).json({ message, duplicate });
    } catch (err) {
      next(err);
    }
  });

  router.post('/conversations/:id/read', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const convId = String(req.params.id);
      const upToSeq = req.body?.upToSeq !== undefined ? Number(req.body.upToSeq) : undefined;
      const { lastReadSeq, updatedMessageIds } = await msgService.markConversationRead(
        db,
        convId,
        req.auth!.user.id,
        upToSeq
      );

      if (updatedMessageIds.length > 0) {
        const { results } = await db
          .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?')
          .bind(convId)
          .all<{ user_id: string }>();
        hub.broadcastToUsers(
          results.map((r) => r.user_id),
          {
            type: 'receipt:update',
            conversationId: convId,
            messageIds: updatedMessageIds,
            userId: req.auth!.user.id,
            status: 'read',
            lastReadSeq,
          }
        );
      }

      res.json({ ok: true, lastReadSeq, updatedCount: updatedMessageIds.length });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/messages/:id', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const message = await msgService.editMessage(db, String(req.params.id), req.auth!.user.id, req.body?.content);
      const { results } = await db
        .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?')
        .bind(message.conversationId)
        .all<{ user_id: string }>();
      hub.broadcastToUsers(
        results.map((r) => r.user_id),
        { type: 'message:updated', conversationId: message.conversationId, message }
      );
      res.json({ message });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/messages/:id', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const forEveryone = req.query.forEveryone === '1' || req.body?.forEveryone === true;
      const msgId = String(req.params.id);
      const result = await msgService.deleteMessage(db, msgId, req.auth!.user.id, forEveryone);
      if (forEveryone) {
        const { results } = await db
          .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?')
          .bind(result.conversationId)
          .all<{ user_id: string }>();
        hub.broadcastToUsers(
          results.map((r) => r.user_id),
          { type: 'message:deleted', conversationId: result.conversationId, messageId: msgId, forEveryone: true }
        );
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/messages/:id/reactions', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const msgId = String(req.params.id);
      const { conversationId, reactions } = await msgService.toggleReaction(
        db,
        msgId,
        req.auth!.user.id,
        String(req.body?.emoji ?? '')
      );
      const { results } = await db
        .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?')
        .bind(conversationId)
        .all<{ user_id: string }>();
      hub.broadcastToUsers(
        results.map((r) => r.user_id),
        { type: 'message:reaction', conversationId, messageId: msgId, reactions }
      );
      res.json({ reactions });
    } catch (err) {
      next(err);
    }
  });

  router.post('/messages/:id/star', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const result = await msgService.toggleStarMessage(db, String(req.params.id), req.auth!.user.id);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/messages/:id/pin', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const msgId = String(req.params.id);
      const result = await msgService.togglePinMessage(db, msgId, req.auth!.user.id);
      const { results } = await db
        .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?')
        .bind(result.conversationId)
        .all<{ user_id: string }>();
      hub.broadcastToUsers(
        results.map((r) => r.user_id),
        { type: 'message:pinned', conversationId: result.conversationId, messageId: msgId, pinned: result.pinned }
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/messages/starred', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const messages = await msgService.listStarredMessages(db, req.auth!.user.id);
      res.json({ messages });
    } catch (err) {
      next(err);
    }
  });

  router.get('/messages/search', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const q = String(req.query.q ?? '');
      const conversationId = req.query.conversationId ? String(req.query.conversationId) : undefined;
      const messages = await msgService.searchMessages(db, req.auth!.user.id, q, conversationId);
      res.json({ messages });
    } catch (err) {
      next(err);
    }
  });

  // --- Groups ---
  router.post('/groups', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const conversation = await groupService.createGroup(db, req.auth!.user.id, req.body ?? {});
      res.status(201).json({ conversation });
    } catch (err) {
      next(err);
    }
  });

  router.get('/groups/search', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const groups = await groupService.searchGroups(db, req.auth!.user.id, String(req.query.q ?? ''));
      res.json({ groups });
    } catch (err) {
      next(err);
    }
  });

  router.post('/groups/join', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const result = await groupService.joinGroupByInviteCode(
        db,
        String(req.body?.inviteCode ?? ''),
        req.auth!.user.id
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/groups/:groupId/members', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const members = await groupService.listGroupMembers(db, String(req.params.groupId), req.auth!.user.id);
      res.json({ members });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/groups/:groupId', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      await groupService.updateGroupSettings(db, String(req.params.groupId), req.auth!.user.id, req.body ?? {});
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/groups/:groupId/members', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      await groupService.addGroupMember(
        db,
        String(req.params.groupId),
        req.auth!.user.id,
        String(req.body?.userId ?? '')
      );
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/groups/:groupId/members/:userId', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      await groupService.updateGroupMemberRoleOrStatus(
        db,
        String(req.params.groupId),
        req.auth!.user.id,
        String(req.params.userId),
        req.body ?? {}
      );
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/groups/:groupId/leave', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      await groupService.leaveGroup(db, String(req.params.groupId), req.auth!.user.id);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // --- Media & Attachments ---
  router.post('/attachments', requireAuth, upload.single('file'), async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      if (!req.file) {
        throw new AppError(400, 'NO_FILE', 'No file provided.');
      }
      const validated = validateAttachmentUpload(req.file.originalname, req.file.mimetype, req.file.size);
      const id = generateId('att');
      const storageKey = `${id}_${validated.safeName}`;
      const resolvedDest = path.resolve(uploadsDir, storageKey);
      if (!resolvedDest.startsWith(path.resolve(uploadsDir) + path.sep)) {
        throw new AppError(400, 'INVALID_PATH', 'Invalid attachment storage path.');
      }
      fs.writeFileSync(resolvedDest, req.file.buffer);

      const attachment = await mcaService.createAttachmentRecord(db, {
        id,
        uploaderId: req.auth!.user.id,
        conversationId: req.body?.conversationId ? String(req.body.conversationId) : null,
        fileName: validated.safeName,
        mimeType: validated.mimeType,
        sizeBytes: validated.sizeBytes,
        storageDriver: 'local',
        storageKey,
        durationMs: req.body?.durationMs ? Number(req.body.durationMs) : null,
      });

      res.status(201).json({ attachment });
    } catch (err) {
      next(err);
    }
  });

  router.get('/attachments/:id', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const att = await mcaService.authorizeAttachmentAccess(db, String(req.params.id), req.auth!.user.id);
      const resolved = path.resolve(uploadsDir, att.storageKey);
      if (!resolved.startsWith(path.resolve(uploadsDir) + path.sep) || !fs.existsSync(resolved)) {
        throw new AppError(404, 'FILE_MISSING', 'Attachment file is unavailable.');
      }
      res.setHeader('Content-Type', att.mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${att.fileName}"`);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.sendFile(resolved);
    } catch (err) {
      next(err);
    }
  });

  // --- Notifications & Calls ---
  router.get('/notifications', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const notifications = await mcaService.listNotifications(db, req.auth!.user.id);
      res.json({ notifications });
    } catch (err) {
      next(err);
    }
  });

  router.post('/notifications/read', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      await mcaService.markNotificationsRead(db, req.auth!.user.id, req.body?.notificationId);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/push/subscribe', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      await mcaService.savePushSubscription(db, req.auth!.user.id, req.body ?? {});
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/calls', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const calls = await mcaService.listCallHistory(db, req.auth!.user.id);
      res.json({ calls });
    } catch (err) {
      next(err);
    }
  });

  router.get('/calls/ice-config', requireAuth, (_req: RequestWithAuth, res: Response) => {
    const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
      { urls: process.env.WEBRTC_STUN_URL || 'stun:stun.l.google.com:19302' },
    ];
    if (process.env.WEBRTC_TURN_URL) {
      iceServers.push({
        urls: process.env.WEBRTC_TURN_URL,
        username: process.env.WEBRTC_TURN_USERNAME || undefined,
        credential: process.env.WEBRTC_TURN_CREDENTIAL || undefined,
      });
    }
    res.json({
      iceServers,
      turnConfigured: Boolean(process.env.WEBRTC_TURN_URL),
    });
  });

  router.post('/calls', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const call = await mcaService.createCallRecord(db, {
        callId: req.body?.callId,
        conversationId: String(req.body?.conversationId ?? ''),
        callerId: req.auth!.user.id,
        calleeId: String(req.body?.calleeId ?? ''),
        callType: req.body?.callType === 'video' ? 'video' : 'voice',
      });
      res.status(201).json({ call });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/calls/:id', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      await mcaService.updateCallStatus(db, String(req.params.id), req.auth!.user.id, req.body?.status);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // --- Reports & Announcements ---
  router.post('/reports', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const result = await mcaService.submitReport(db, req.auth!.user.id, req.body ?? {});
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/announcements', requireAuth, async (_req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const { results } = await db
        .prepare('SELECT * FROM system_announcements WHERE active = 1 ORDER BY created_at DESC LIMIT 5')
        .all<Record<string, unknown>>();
      res.json({
        announcements: results.map((r) => ({
          id: String(r.id),
          title: String(r.title),
          body: String(r.body),
          createdBy: String(r.created_by),
          active: Boolean(r.active),
          createdAt: Number(r.created_at),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  // --- Admin Routes ---
  router.get('/admin/claim-status', requireAuth, async (_req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const status = await mcaService.getAdminClaimStatus(db, process.env.ADMIN_CLAIM_CODE);
      res.json(status);
    } catch (err) {
      next(err);
    }
  });

  router.post('/admin/claim', requireAuth, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const role = await mcaService.claimInitialAdmin(
        db,
        req.auth!.user.id,
        req.body?.claimCode,
        process.env.ADMIN_CLAIM_CODE,
        req.requestId ?? ''
      );
      res.json({ ok: true, role });
    } catch (err) {
      next(err);
    }
  });

  router.get('/admin/overview', requireAuth, requireAdmin, async (_req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const overview = await mcaService.getAdminOverview(db);
      res.json(overview);
    } catch (err) {
      next(err);
    }
  });

  router.post('/admin/users/:id/moderate', requireAuth, requireAdmin, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const targetUserId = String(req.params.id);
      const suspend = Boolean(req.body?.suspend);
      await mcaService.adminModerateUser(
        db,
        req.auth!.user.id,
        targetUserId,
        suspend,
        req.body?.reason,
        req.requestId
      );
      if (suspend) {
        hub.disconnectUser(targetUserId);
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/admin/reports/:id', requireAuth, requireAdmin, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      await mcaService.adminUpdateReport(
        db,
        req.auth!.user.id,
        String(req.params.id),
        req.body?.status,
        req.body?.note,
        req.requestId
      );
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/admin/announcements', requireAuth, requireAdmin, async (req: RequestWithAuth, res: Response, next: NextFunction) => {
    try {
      const announcement = await mcaService.adminCreateAnnouncement(
        db,
        req.auth!.user.id,
        String(req.body?.title ?? ''),
        String(req.body?.body ?? ''),
        req.requestId
      );
      res.status(201).json({ announcement });
    } catch (err) {
      next(err);
    }
  });

  // Error handler (never leaks stack traces or sensitive values)
  router.use((err: unknown, req: RequestWithAuth, res: Response, _next: NextFunction) => {
    const info = classifyError(err);
    if (info.status >= 500) {
      recordDiagnostic({
        requestId: req.requestId ?? 'unknown',
        route: req.path,
        method: req.method,
        category: info.category,
        status: info.status,
        durationMs: 0,
        message: err instanceof Error ? err.message : 'Internal error',
      });
    }
    res.status(info.status).json({
      error: info.message,
      code: info.code,
      requestId: req.requestId,
    });
  });

  return router;
}
