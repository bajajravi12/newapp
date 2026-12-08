import type { WebSocket } from 'ws';
import type { D1LikeDatabase } from '../db/client';
import type { CallType, RealtimeEvent } from '../../shared/types';
import { assertConversationMember } from '../services/messagingService';
import { createCallRecord, updateCallStatus } from '../services/mediaCallsAdminService';

interface ClientMeta {
  userId: string;
  sessionId: string;
  displayName: string;
}

export class RealtimeHub {
  private readonly userSockets = new Map<string, Set<WebSocket>>();
  private readonly socketMeta = new WeakMap<WebSocket, ClientMeta>();
  private readonly db: D1LikeDatabase;

  constructor(db: D1LikeDatabase) {
    this.db = db;
  }

  async registerConnection(ws: WebSocket, meta: ClientMeta): Promise<void> {
    this.socketMeta.set(ws, meta);
    let set = this.userSockets.get(meta.userId);
    const wasOffline = !set || set.size === 0;
    if (!set) {
      set = new Set();
      this.userSockets.set(meta.userId, set);
    }
    set.add(ws);

    if (wasOffline) {
      const now = Date.now();
      await this.db
        .prepare('UPDATE users SET is_online = 1, last_seen_at = ? WHERE id = ?')
        .bind(now, meta.userId)
        .run();
      this.broadcastPresence(meta.userId, true, now);
    }

    this.sendToSocket(ws, {
      type: 'connected',
      userId: meta.userId,
      serverTime: Date.now(),
    });

    ws.on('message', (raw) => {
      void this.handleMessage(ws, String(raw));
    });

    ws.on('close', () => {
      void this.unregisterConnection(ws);
    });
  }

  private async unregisterConnection(ws: WebSocket): Promise<void> {
    const meta = this.socketMeta.get(ws);
    if (!meta) return;
    const set = this.userSockets.get(meta.userId);
    if (!set) return;
    set.delete(ws);
    if (set.size === 0) {
      this.userSockets.delete(meta.userId);
      const now = Date.now();
      try {
        await this.db
          .prepare('UPDATE users SET is_online = 0, last_seen_at = ? WHERE id = ?')
          .bind(now, meta.userId)
          .run();
        this.broadcastPresence(meta.userId, false, now);
      } catch {
        // Ignore DB errors during shutdown
      }
    }
  }

  private broadcastPresence(userId: string, isOnline: boolean, lastSeenAt: number): void {
    const event: RealtimeEvent = { type: 'presence', userId, isOnline, lastSeenAt };
    for (const [uid, sockets] of this.userSockets.entries()) {
      if (uid === userId) continue;
      for (const s of sockets) {
        this.sendToSocket(s, event);
      }
    }
  }

  private async handleMessage(ws: WebSocket, raw: string): Promise<void> {
    const meta = this.socketMeta.get(ws);
    if (!meta) return;

    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.type === 'ping') {
      this.sendToSocket(ws, { type: 'pong', serverTime: Date.now() });
      return;
    }

    if (msg.type === 'typing' && typeof msg.conversationId === 'string') {
      try {
        await assertConversationMember(this.db, msg.conversationId, meta.userId);
        const { results } = await this.db
          .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?')
          .bind(msg.conversationId)
          .all<{ user_id: string }>();

        const recipients = results.map((r) => r.user_id).filter((id) => id !== meta.userId);
        this.broadcastToUsers(recipients, {
          type: 'typing',
          conversationId: msg.conversationId,
          userId: meta.userId,
          displayName: meta.displayName,
          isTyping: Boolean(msg.isTyping),
        });
      } catch {
        // Ignore unauthorized typing events
      }
      return;
    }

    if (msg.type === 'call:signal' && typeof msg.toUserId === 'string' && typeof msg.conversationId === 'string') {
      const signalType = msg.signalType as
        | 'invite'
        | 'accept'
        | 'reject'
        | 'end'
        | 'offer'
        | 'answer'
        | 'ice';
      const callId = typeof msg.callId === 'string' ? msg.callId : '';
      const callType: CallType = msg.callType === 'video' ? 'video' : 'voice';

      try {
        if (signalType === 'invite') {
          await createCallRecord(this.db, {
            callId,
            conversationId: msg.conversationId,
            callerId: meta.userId,
            calleeId: msg.toUserId,
            callType,
          });
        } else if (signalType === 'accept') {
          await updateCallStatus(this.db, callId, meta.userId, 'active');
        } else if (signalType === 'reject') {
          await updateCallStatus(this.db, callId, meta.userId, 'rejected');
        } else if (signalType === 'end') {
          await updateCallStatus(this.db, callId, meta.userId, 'ended');
        }

        this.broadcastToUsers([msg.toUserId], {
          type: 'call:signal',
          callId,
          fromUserId: meta.userId,
          toUserId: msg.toUserId,
          conversationId: msg.conversationId,
          callType,
          signalType,
          payload: msg.payload,
        });
      } catch {
        // Ignore invalid call signal
      }
    }
  }

  broadcastToUsers(userIds: string[], event: RealtimeEvent): void {
    const unique = new Set(userIds);
    for (const uid of unique) {
      const sockets = this.userSockets.get(uid);
      if (!sockets) continue;
      for (const s of sockets) {
        this.sendToSocket(s, event);
      }
    }
  }

  disconnectUser(userId: string): void {
    const sockets = this.userSockets.get(userId);
    if (!sockets) return;
    for (const s of sockets) {
      try {
        s.close(4001, 'Session revoked');
      } catch {
        // ignore
      }
    }
  }

  getOnlineUserCount(): number {
    return this.userSockets.size;
  }

  private sendToSocket(ws: WebSocket, event: RealtimeEvent): void {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(event));
    }
  }
}
