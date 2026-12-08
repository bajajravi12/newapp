import type { WorkerEnv } from '../types';
import type { CallType, RealtimeEvent } from '../../shared/types';
import { assertConversationMember } from '../../server/services/messagingService';
import { createCallRecord, updateCallStatus } from '../../server/services/mediaCallsAdminService';

interface SessionAttachment {
  userId: string;
  sessionId: string;
  displayName: string;
}

interface CFWebSocket extends WebSocket {
  serializeAttachment(data: unknown): void;
  deserializeAttachment(): unknown;
  accept(): void;
}

interface DurableObjectStateLike {
  acceptWebSocket(ws: WebSocket, tags?: string[]): void;
  getWebSockets(tag?: string): CFWebSocket[];
}

export class ChatRoomDO {
  private readonly state: DurableObjectStateLike;
  private readonly env: WorkerEnv;

  constructor(state: DurableObjectStateLike, env: WorkerEnv) {
    this.state = state;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // Internal Worker-to-DO broadcast endpoint
    if (url.pathname === '/internal/broadcast' && request.method === 'POST') {
      const body = (await request.json()) as {
        userIds: string[];
        event: RealtimeEvent;
      };
      this.broadcastToUsers(body.userIds, body.event);
      return Response.json({ ok: true });
    }

    if (url.pathname === '/internal/disconnect' && request.method === 'POST') {
      const body = (await request.json()) as { userId: string };
      for (const ws of this.state.getWebSockets(body.userId)) {
        try {
          ws.close(4001, 'Session revoked');
        } catch {
          // ignore
        }
      }
      return Response.json({ ok: true });
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const userId = url.searchParams.get('userId') ?? '';
    const sessionId = url.searchParams.get('sessionId') ?? '';
    const displayName = url.searchParams.get('displayName') ?? 'User';
    if (!userId) {
      return new Response('Unauthorized', { status: 401 });
    }

    const WebSocketPairCtor = (globalThis as unknown as { WebSocketPair: new () => { 0: WebSocket; 1: CFWebSocket } }).WebSocketPair;
    const pair = new WebSocketPairCtor();
    const client = pair[0];
    const server = pair[1];

    const wasOffline = this.state.getWebSockets(userId).length === 0;
    this.state.acceptWebSocket(server, [userId]);
    server.serializeAttachment({ userId, sessionId, displayName } satisfies SessionAttachment);

    if (wasOffline) {
      const now = Date.now();
      await this.env.DB.prepare('UPDATE users SET is_online = 1, last_seen_at = ? WHERE id = ?')
        .bind(now, userId)
        .run();
      this.broadcastAll({ type: 'presence', userId, isOnline: true, lastSeenAt: now }, userId);
    }

    server.send(JSON.stringify({ type: 'connected', userId, serverTime: Date.now() } satisfies RealtimeEvent));
    return new Response(null, { status: 101, webSocket: client } as ResponseInit);
  }

  async webSocketMessage(ws: CFWebSocket, message: string | ArrayBuffer): Promise<void> {
    const meta = ws.deserializeAttachment() as SessionAttachment | null;
    if (!meta) return;

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(typeof message === 'string' ? message : new TextDecoder().decode(message));
    } catch {
      return;
    }

    if (parsed.type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong', serverTime: Date.now() } satisfies RealtimeEvent));
      return;
    }

    if (parsed.type === 'typing' && typeof parsed.conversationId === 'string') {
      try {
        await assertConversationMember(this.env.DB, parsed.conversationId, meta.userId);
        const { results } = await this.env.DB
          .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?')
          .bind(parsed.conversationId)
          .all<{ user_id: string }>();
        const recipients = results.map((r) => r.user_id).filter((id) => id !== meta.userId);
        this.broadcastToUsers(recipients, {
          type: 'typing',
          conversationId: parsed.conversationId,
          userId: meta.userId,
          displayName: meta.displayName,
          isTyping: Boolean(parsed.isTyping),
        });
      } catch {
        // ignore unauthorized typing
      }
      return;
    }

    if (parsed.type === 'call:signal' && typeof parsed.toUserId === 'string' && typeof parsed.conversationId === 'string') {
      const signalType = parsed.signalType as 'invite' | 'accept' | 'reject' | 'end' | 'offer' | 'answer' | 'ice';
      const callId = typeof parsed.callId === 'string' ? parsed.callId : '';
      const callType: CallType = parsed.callType === 'video' ? 'video' : 'voice';
      try {
        if (signalType === 'invite') {
          await createCallRecord(this.env.DB, {
            callId,
            conversationId: parsed.conversationId,
            callerId: meta.userId,
            calleeId: parsed.toUserId,
            callType,
          });
        } else if (signalType === 'accept') {
          await updateCallStatus(this.env.DB, callId, meta.userId, 'active');
        } else if (signalType === 'reject') {
          await updateCallStatus(this.env.DB, callId, meta.userId, 'rejected');
        } else if (signalType === 'end') {
          await updateCallStatus(this.env.DB, callId, meta.userId, 'ended');
        }

        this.broadcastToUsers([parsed.toUserId], {
          type: 'call:signal',
          callId,
          fromUserId: meta.userId,
          toUserId: parsed.toUserId,
          conversationId: parsed.conversationId,
          callType,
          signalType,
          payload: parsed.payload,
        });
      } catch {
        // ignore invalid signal
      }
    }
  }

  async webSocketClose(ws: CFWebSocket): Promise<void> {
    const meta = ws.deserializeAttachment() as SessionAttachment | null;
    if (!meta) return;
    if (this.state.getWebSockets(meta.userId).length === 0) {
      const now = Date.now();
      await this.env.DB.prepare('UPDATE users SET is_online = 0, last_seen_at = ? WHERE id = ?')
        .bind(now, meta.userId)
        .run();
      this.broadcastAll({ type: 'presence', userId: meta.userId, isOnline: false, lastSeenAt: now }, meta.userId);
    }
  }

  private broadcastToUsers(userIds: string[], event: RealtimeEvent): void {
    const payload = JSON.stringify(event);
    for (const uid of new Set(userIds)) {
      for (const ws of this.state.getWebSockets(uid)) {
        try {
          ws.send(payload);
        } catch {
          // ignore closed socket
        }
      }
    }
  }

  private broadcastAll(event: RealtimeEvent, excludeUserId?: string): void {
    const payload = JSON.stringify(event);
    for (const ws of this.state.getWebSockets()) {
      const meta = ws.deserializeAttachment() as SessionAttachment | null;
      if (excludeUserId && meta?.userId === excludeUserId) continue;
      try {
        ws.send(payload);
      } catch {
        // ignore
      }
    }
  }
}
