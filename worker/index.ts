import type { WorkerEnv } from './types';
import { ChatRoomDO } from './durable-objects/ChatRoomDO';
import { AppError, classifyError, createRequestId } from '../server/core/errors';
import * as authService from '../server/services/authService';
import * as msgService from '../server/services/messagingService';
import * as groupService from '../server/services/groupService';
import * as mcaService from '../server/services/mediaCallsAdminService';
import type { RealtimeEvent } from '../shared/types';

export { ChatRoomDO };

function getHubStub(env: WorkerEnv) {
  const id = env.CHAT_HUB.idFromName('global-hub');
  return env.CHAT_HUB.get(id);
}

async function broadcastToUsers(env: WorkerEnv, userIds: string[], event: RealtimeEvent): Promise<void> {
  if (userIds.length === 0) return;
  const stub = getHubStub(env);
  await stub.fetch('https://hub/internal/broadcast', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userIds, event }),
  });
}

function getBearerToken(request: Request): string | null {
  const auth = request.headers.get('Authorization');
  if (auth && auth.startsWith('Bearer ')) return auth.slice(7).trim();
  const cookie = request.headers.get('Cookie') ?? '';
  for (const part of cookie.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === 'aarvi_session') {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

function jsonWithHeaders(data: unknown, status = 200, requestId?: string, extraHeaders?: Record<string, string>): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...(requestId ? { 'X-Request-Id': requestId } : {}),
    ...(extraHeaders ?? {}),
  };
  return new Response(JSON.stringify(data), { status, headers });
}

async function readJsonBody<T = Record<string, unknown>>(request: Request): Promise<T> {
  const text = await request.text();
  if (text.length > 2 * 1024 * 1024) {
    throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds 2 MB limit.');
  }
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new AppError(400, 'INVALID_JSON', 'Invalid JSON body.');
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    // Keep request setup inside the error boundary: even failures while creating
    // diagnostics or parsing the URL must return a controlled response, not 1101.
    let requestId = `req_${Date.now().toString(36)}`;
    try {
      requestId = createRequestId();
      const url = new URL(request.url);
      const { pathname, searchParams } = url;
      // WebSocket upgrade -> Durable Object
      if (pathname === '/ws') {
        const token = searchParams.get('token') || getBearerToken(request);
        if (!token) return new Response('Unauthorized', { status: 401 });
        const ctx = await authService.verifySessionToken(env.DB, token);
        if (!ctx) return new Response('Unauthorized', { status: 401 });

        const stub = getHubStub(env);
        const doUrl = new URL(request.url);
        doUrl.searchParams.set('userId', ctx.user.id);
        doUrl.searchParams.set('sessionId', ctx.sessionId);
        doUrl.searchParams.set('displayName', ctx.user.displayName);
        return stub.fetch(new Request(doUrl.toString(), request));
      }

      if (!pathname.startsWith('/api/')) {
        if (env.ASSETS) return env.ASSETS.fetch(request);
        return new Response('Not Found', { status: 404 });
      }

      // Health checks
      if (pathname === '/api/health' && request.method === 'GET') {
        const deep = searchParams.get('deep') === '1';
        if (!deep) return jsonWithHeaders({ ok: true, service: 'aarvi-live-worker', timestamp: Date.now() }, 200, requestId);
        const migRow = await env.DB.prepare('SELECT COUNT(*) as cnt FROM schema_migrations').first<{ cnt: number }>();
        return jsonWithHeaders(
          {
            ok: true,
            service: 'aarvi-live-worker',
            database: 'connected',
            migrationsApplied: Number(migRow?.cnt ?? 0),
            timestamp: Date.now(),
          },
          200,
          requestId
        );
      }

      // Public auth endpoints
      if (pathname === '/api/auth/register' && request.method === 'POST') {
        const body = await readJsonBody<{
          username: string;
          displayName: string;
          password: string;
          confirmPassword?: string;
          deviceName?: string;
        }>(request);
        if (
          typeof body.confirmPassword !== 'string' ||
          typeof body.password !== 'string' ||
          body.confirmPassword !== body.password
        ) {
          throw new AppError(400, 'PASSWORD_MISMATCH', 'A matching confirm password is required.');
        }
        const result = await authService.registerUser(env.DB, {
          username: body.username,
          displayName: body.displayName,
          password: body.password,
          deviceName: body.deviceName,
          ipAddress: request.headers.get('CF-Connecting-IP') ?? '',
          userAgent: request.headers.get('User-Agent') ?? '',
        });
        return jsonWithHeaders(result, 201, requestId, {
          'Set-Cookie': `aarvi_session=${encodeURIComponent(result.token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800`,
        });
      }

      if (pathname === '/api/auth/login' && request.method === 'POST') {
        const body = await readJsonBody<{ username: string; password: string; deviceName?: string }>(request);
        const result = await authService.loginUser(env.DB, {
          ...body,
          ipAddress: request.headers.get('CF-Connecting-IP') ?? '',
          userAgent: request.headers.get('User-Agent') ?? '',
        });
        return jsonWithHeaders(result, 200, requestId, {
          'Set-Cookie': `aarvi_session=${encodeURIComponent(result.token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800`,
        });
      }

      if (pathname === '/api/auth/recover' && request.method === 'POST') {
        const body = await readJsonBody<{ username: string; recoveryKey: string; newPassword: string }>(request);
        const result = await authService.recoverAccountPassword(env.DB, {
          ...body,
          ipAddress: request.headers.get('CF-Connecting-IP') ?? '',
        });
        return jsonWithHeaders({ ok: true, recoveryKey: result.recoveryKey }, 200, requestId);
      }

      // Authenticated endpoints
      const token = getBearerToken(request);
      if (!token) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required.');
      const auth = await authService.verifySessionToken(env.DB, token);
      if (!auth) throw new AppError(401, 'SESSION_EXPIRED', 'Session is invalid or expired.');

      if (pathname === '/api/auth/me' && request.method === 'GET') {
        const settings = await authService.getUserSettings(env.DB, auth.user.id);
        return jsonWithHeaders({ user: auth.user, sessionId: auth.sessionId, token, settings }, 200, requestId);
      }

      if (pathname === '/api/auth/logout' && request.method === 'POST') {
        await authService.revokeSession(env.DB, auth.sessionId, auth.user.id);
        return jsonWithHeaders({ ok: true }, 200, requestId, {
          'Set-Cookie': 'aarvi_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0',
        });
      }

      if (pathname === '/api/auth/logout-all' && request.method === 'POST') {
        await authService.revokeAllSessions(env.DB, auth.user.id);
        await getHubStub(env).fetch('https://hub/internal/disconnect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: auth.user.id }),
        });
        return jsonWithHeaders({ ok: true }, 200, requestId);
      }

      if (pathname === '/api/conversations' && request.method === 'GET') {
        const conversations = await msgService.listConversations(env.DB, auth.user.id, {
          archived: searchParams.get('archived') === '1',
        });
        return jsonWithHeaders({ conversations }, 200, requestId);
      }

      if (pathname === '/api/conversations/direct' && request.method === 'POST') {
        const body = await readJsonBody<{ targetUserId: string }>(request);
        const conversation = await msgService.getOrCreateDirectConversation(env.DB, auth.user.id, body.targetUserId);
        return jsonWithHeaders({ conversation }, 200, requestId);
      }

      const msgMatch = /^\/api\/conversations\/([^/]+)\/messages$/.exec(pathname);
      if (msgMatch) {
        const convId = msgMatch[1];
        if (request.method === 'GET') {
          const result = await msgService.listConversationMessages(env.DB, convId, auth.user.id, {
            beforeSeq: searchParams.get('beforeSeq') ? Number(searchParams.get('beforeSeq')) : undefined,
            afterSeq: searchParams.get('afterSeq') ? Number(searchParams.get('afterSeq')) : undefined,
            limit: searchParams.get('limit') ? Number(searchParams.get('limit')) : 40,
          });
          return jsonWithHeaders(result, 200, requestId);
        }
        if (request.method === 'POST') {
          const body = await readJsonBody<{
            clientMessageId: string;
            type?: 'text' | 'image' | 'video' | 'audio' | 'voice' | 'document';
            content?: string;
            replyToId?: string;
            forwardedFromId?: string;
            attachmentId?: string;
          }>(request);
          const { message, duplicate, recipientIds } = await msgService.sendMessage(env.DB, {
            conversationId: convId,
            senderId: auth.user.id,
            ...body,
          });
          if (!duplicate) {
            await broadcastToUsers(env, [auth.user.id, ...recipientIds], {
              type: 'message:new',
              conversationId: convId,
              message,
            });
          }
          return jsonWithHeaders({ message, duplicate }, duplicate ? 200 : 201, requestId);
        }
      }

      if (pathname === '/api/groups' && request.method === 'POST') {
        const body = await readJsonBody<{ name: string; description?: string; memberIds?: string[] }>(request);
        const conversation = await groupService.createGroup(env.DB, auth.user.id, body);
        return jsonWithHeaders({ conversation }, 201, requestId);
      }

      if (pathname === '/api/admin/claim' && request.method === 'POST') {
        const body = await readJsonBody<{ claimCode?: string }>(request);
        const role = await mcaService.claimInitialAdmin(env.DB, auth.user.id, body.claimCode, env.ADMIN_CLAIM_CODE, requestId);
        return jsonWithHeaders({ ok: true, role }, 200, requestId);
      }

      if (pathname === '/api/admin/overview' && request.method === 'GET') {
        if (!auth.adminRole) throw new AppError(403, 'ADMIN_REQUIRED', 'Administrator privileges required.');
        const overview = await mcaService.getAdminOverview(env.DB);
        return jsonWithHeaders(overview, 200, requestId);
      }

      return jsonWithHeaders({ error: 'Not Found', code: 'NOT_FOUND', requestId }, 404, requestId);
    } catch (err) {
      // Mirror the defensive error handling used by the stable Bsjdj Worker.
      // Log the underlying exception in Cloudflare Workers Logs; never expose internals to clients.
      console.error('[AARVI_WORKER_EXCEPTION]', {
        requestId,
        method: request.method,
        url: request.url,
        error: err instanceof Error ? err.stack || err.message : String(err),
      });
      try {
        const info = classifyError(err);
        return jsonWithHeaders({ error: info.message, code: info.code, requestId }, info.status, requestId);
      } catch (responseError) {
        console.error('[AARVI_ERROR_HANDLER_FAILURE]', responseError);
        return new Response(JSON.stringify({
          error: 'An unexpected server error occurred.',
          code: 'INTERNAL_ERROR',
          requestId,
        }), {
          status: 500,
          headers: { 'Content-Type': 'application/json', 'X-Request-Id': requestId },
        });
      }
    }
  },
};
