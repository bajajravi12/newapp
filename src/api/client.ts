import type {
  AdminDashboardStats,
  AttachmentInfo,
  AuditLogRecord,
  CallRecord,
  ConversationSummary,
  GroupMemberInfo,
  MessageRecord,
  MessageType,
  NotificationItem,
  PublicUser,
  ReactionSummary,
  RealtimeEvent,
  ReportRecord,
  SessionInfo,
  SystemAnnouncement,
  UserSettings,
} from '../../shared/types';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let inMemoryToken: string | null = null;

export function setApiToken(token: string | null): void {
  inMemoryToken = token;
}

export function getApiToken(): string | null {
  return inMemoryToken;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    ...(init?.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (inMemoryToken && !headers['Authorization']) {
    headers['Authorization'] = `Bearer ${inMemoryToken}`;
  }

  const res = await fetch(path, {
    ...init,
    credentials: 'include',
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      res.status,
      String(data.code ?? 'API_ERROR'),
      String(data.error ?? `Request failed (${res.status})`)
    );
  }
  return data as T;
}

export const api = {
  health(deep = false) {
    return request<Record<string, unknown>>(deep ? '/api/health?deep=1' : '/api/health');
  },

  // Auth
  register(payload: { username: string; displayName: string; password: string; confirmPassword?: string; deviceName?: string }) {
    return request<{ user: PublicUser; token: string; sessionId: string; recoveryKey: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  login(payload: { username: string; password: string; deviceName?: string }) {
    return request<{ user: PublicUser; token: string; sessionId: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  recover(payload: { username: string; recoveryKey: string; newPassword: string }) {
    return request<{ ok: boolean; recoveryKey: string }>('/api/auth/recover', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  me() {
    return request<{
      authenticated?: boolean;
      user?: PublicUser;
      sessionId?: string;
      token?: string | null;
      settings?: UserSettings;
    }>('/api/auth/me?optional=1');
  },
  logout() {
    return request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },
  logoutAll() {
    return request<{ ok: boolean }>('/api/auth/logout-all', { method: 'POST' });
  },
  listSessions() {
    return request<{ sessions: SessionInfo[] }>('/api/auth/sessions');
  },
  revokeSession(id: string) {
    return request<{ ok: boolean }>(`/api/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
  changePassword(currentPassword: string, newPassword: string) {
    return request<{ ok: boolean }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  },
  regenerateRecoveryKey() {
    return request<{ recoveryKey: string }>('/api/auth/recovery-key/regenerate', { method: 'POST' });
  },

  // Profile & Settings & Users
  updateProfile(patch: { displayName?: string; bio?: string; avatarUrl?: string | null }) {
    return request<{ user: PublicUser }>('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },
  updateSettings(patch: Partial<UserSettings>) {
    return request<{ settings: UserSettings }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },
  searchUsers(q: string) {
    return request<{ users: PublicUser[] }>(`/api/users/search?q=${encodeURIComponent(q)}`);
  },
  listBlocked() {
    return request<{ blocked: PublicUser[] }>('/api/blocks');
  },
  blockUser(targetUserId: string) {
    return request<{ ok: boolean }>('/api/blocks', {
      method: 'POST',
      body: JSON.stringify({ targetUserId }),
    });
  },
  unblockUser(userId: string) {
    return request<{ ok: boolean }>(`/api/blocks/${encodeURIComponent(userId)}`, { method: 'DELETE' });
  },

  // Conversations & Messages
  listConversations(archived = false) {
    return request<{ conversations: ConversationSummary[] }>(
      archived ? '/api/conversations?archived=1' : '/api/conversations'
    );
  },
  createDirectConversation(targetUserId: string) {
    return request<{ conversation: ConversationSummary }>('/api/conversations/direct', {
      method: 'POST',
      body: JSON.stringify({ targetUserId }),
    });
  },
  updateConversationState(
    conversationId: string,
    patch: { mutedUntil?: number | null; isArchived?: boolean; deleteForMe?: boolean }
  ) {
    return request<{ ok: boolean }>(`/api/conversations/${encodeURIComponent(conversationId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },
  listMessages(conversationId: string, params?: { beforeSeq?: number; afterSeq?: number; limit?: number }) {
    const sp = new URLSearchParams();
    if (params?.beforeSeq !== undefined) sp.set('beforeSeq', String(params.beforeSeq));
    if (params?.afterSeq !== undefined) sp.set('afterSeq', String(params.afterSeq));
    if (params?.limit !== undefined) sp.set('limit', String(params.limit));
    const qs = sp.toString();
    return request<{ messages: MessageRecord[]; hasMore: boolean }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages${qs ? `?${qs}` : ''}`
    );
  },
  sendMessage(
    conversationId: string,
    payload: {
      clientMessageId: string;
      type?: MessageType;
      content?: string;
      replyToId?: string | null;
      forwardedFromId?: string | null;
      attachmentId?: string | null;
    }
  ) {
    return request<{ message: MessageRecord; duplicate: boolean }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },
  markRead(conversationId: string, upToSeq?: number) {
    return request<{ ok: boolean; lastReadSeq: number }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/read`,
      { method: 'POST', body: JSON.stringify({ upToSeq }) }
    );
  },
  editMessage(messageId: string, content: string) {
    return request<{ message: MessageRecord }>(`/api/messages/${encodeURIComponent(messageId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ content }),
    });
  },
  deleteMessage(messageId: string, forEveryone: boolean) {
    return request<{ ok: boolean }>(
      `/api/messages/${encodeURIComponent(messageId)}${forEveryone ? '?forEveryone=1' : ''}`,
      { method: 'DELETE', body: JSON.stringify({ forEveryone }) }
    );
  },
  toggleReaction(messageId: string, emoji: string) {
    return request<{ reactions: ReactionSummary[] }>(`/api/messages/${encodeURIComponent(messageId)}/reactions`, {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    });
  },
  toggleStar(messageId: string) {
    return request<{ starred: boolean }>(`/api/messages/${encodeURIComponent(messageId)}/star`, { method: 'POST' });
  },
  togglePin(messageId: string) {
    return request<{ pinned: boolean }>(`/api/messages/${encodeURIComponent(messageId)}/pin`, { method: 'POST' });
  },
  listStarred() {
    return request<{ messages: MessageRecord[] }>('/api/messages/starred');
  },
  searchMessages(q: string, conversationId?: string) {
    const sp = new URLSearchParams({ q });
    if (conversationId) sp.set('conversationId', conversationId);
    return request<{ messages: MessageRecord[] }>(`/api/messages/search?${sp.toString()}`);
  },

  // Groups
  createGroup(payload: {
    name: string;
    description?: string;
    memberIds?: string[];
    requireApproval?: boolean;
    onlyAdminsPost?: boolean;
  }) {
    return request<{ conversation: ConversationSummary }>('/api/groups', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  searchGroups(q: string) {
    return request<{ groups: Array<{ id: string; conversationId: string; name: string; description: string; avatarUrl: string | null; memberCount: number }> }>(
      `/api/groups/search?q=${encodeURIComponent(q)}`
    );
  },
  joinGroup(inviteCode: string) {
    return request<{ status: 'joined' | 'pending'; groupName: string; conversationId: string }>('/api/groups/join', {
      method: 'POST',
      body: JSON.stringify({ inviteCode }),
    });
  },
  listGroupMembers(groupId: string) {
    return request<{ members: GroupMemberInfo[] }>(`/api/groups/${encodeURIComponent(groupId)}/members`);
  },
  updateGroup(
    groupId: string,
    patch: {
      name?: string;
      description?: string;
      requireApproval?: boolean;
      onlyAdminsPost?: boolean;
      announcement?: string | null;
      regenerateInvite?: boolean;
    }
  ) {
    return request<{ ok: boolean }>(`/api/groups/${encodeURIComponent(groupId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },
  addGroupMember(groupId: string, userId: string) {
    return request<{ ok: boolean }>(`/api/groups/${encodeURIComponent(groupId)}/members`, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    });
  },
  updateGroupMember(groupId: string, userId: string, action: { role?: 'admin' | 'member'; remove?: boolean; approvePending?: boolean }) {
    return request<{ ok: boolean }>(
      `/api/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(userId)}`,
      { method: 'PATCH', body: JSON.stringify(action) }
    );
  },
  leaveGroup(groupId: string) {
    return request<{ ok: boolean }>(`/api/groups/${encodeURIComponent(groupId)}/leave`, { method: 'POST' });
  },

  // Upload with real progress
  uploadAttachment(
    file: File,
    conversationId: string | undefined,
    onProgress?: (percent: number) => void,
    durationMs?: number
  ): Promise<{ attachment: AttachmentInfo }> {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      form.append('file', file);
      if (conversationId) form.append('conversationId', conversationId);
      if (durationMs !== undefined) form.append('durationMs', String(durationMs));

      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/attachments');
      xhr.withCredentials = true;
      if (inMemoryToken) {
        xhr.setRequestHeader('Authorization', `Bearer ${inMemoryToken}`);
      }
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && onProgress) {
          onProgress(Math.round((ev.loaded / ev.total) * 100));
        }
      };
      xhr.onload = () => {
        try {
          const json = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(json);
          } else {
            reject(new ApiError(xhr.status, String(json.code ?? 'UPLOAD_ERROR'), String(json.error ?? 'Upload failed')));
          }
        } catch {
          reject(new ApiError(xhr.status, 'UPLOAD_ERROR', 'Upload failed'));
        }
      };
      xhr.onerror = () => reject(new ApiError(0, 'NETWORK_ERROR', 'Network error during upload'));
      xhr.send(form);
    });
  },

  // Notifications & Calls
  listNotifications() {
    return request<{ notifications: NotificationItem[] }>('/api/notifications');
  },
  markNotificationsRead(notificationId?: string) {
    return request<{ ok: boolean }>('/api/notifications/read', {
      method: 'POST',
      body: JSON.stringify({ notificationId }),
    });
  },
  savePushSubscription(sub: { endpoint: string; p256dh?: string; auth?: string }) {
    return request<{ ok: boolean }>('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify(sub),
    });
  },
  listCalls() {
    return request<{ calls: CallRecord[] }>('/api/calls');
  },
  getIceConfig() {
    return request<{ iceServers: RTCIceServer[]; turnConfigured: boolean }>('/api/calls/ice-config');
  },
  createCall(payload: { callId: string; conversationId: string; calleeId: string; callType: 'voice' | 'video' }) {
    return request<{ call: CallRecord }>('/api/calls', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  updateCall(callId: string, status: 'active' | 'ended' | 'missed' | 'rejected') {
    return request<{ ok: boolean }>(`/api/calls/${encodeURIComponent(callId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  // Reports & Admin
  submitReport(payload: { targetUserId?: string; conversationId?: string; messageId?: string; reason: string }) {
    return request<{ id: string }>('/api/reports', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  listAnnouncements() {
    return request<{ announcements: SystemAnnouncement[] }>('/api/announcements');
  },
  adminClaimStatus() {
    return request<{ hasAdmin: boolean; requiresClaimCode: boolean }>('/api/admin/claim-status');
  },
  claimAdmin(claimCode?: string) {
    return request<{ ok: boolean; role: string }>('/api/admin/claim', {
      method: 'POST',
      body: JSON.stringify({ claimCode }),
    });
  },
  adminOverview() {
    return request<{
      stats: AdminDashboardStats;
      users: PublicUser[];
      reports: ReportRecord[];
      auditLogs: AuditLogRecord[];
      announcements: SystemAnnouncement[];
      workerErrors: Array<{ requestId: string; route: string; method: string; status: number; message: string }>;
    }>('/api/admin/overview');
  },
  adminModerateUser(userId: string, suspend: boolean, reason?: string) {
    return request<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(userId)}/moderate`, {
      method: 'POST',
      body: JSON.stringify({ suspend, reason }),
    });
  },
  adminUpdateReport(reportId: string, status: 'reviewed' | 'resolved' | 'dismissed', note?: string) {
    return request<{ ok: boolean }>(`/api/admin/reports/${encodeURIComponent(reportId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, note }),
    });
  },
  adminCreateAnnouncement(title: string, body: string) {
    return request<{ announcement: SystemAnnouncement }>('/api/admin/announcements', {
      method: 'POST',
      body: JSON.stringify({ title, body }),
    });
  },
};

export function createRealtimeSocket(
  token: string,
  onEvent: (ev: RealtimeEvent) => void,
  onStatusChange: (status: 'connected' | 'reconnecting' | 'offline') => void
): { send: (payload: unknown) => void; close: () => void } {
  let ws: WebSocket | null = null;
  let closedByClient = false;
  let reconnectAttempts = 0;
  let heartbeatTimer: number | null = null;
  let reconnectTimer: number | null = null;

  const connect = () => {
    if (closedByClient) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
    ws = new WebSocket(url);

    ws.onopen = () => {
      reconnectAttempts = 0;
      onStatusChange('connected');
      if (heartbeatTimer) window.clearInterval(heartbeatTimer);
      heartbeatTimer = window.setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 25_000);
    };

    ws.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(String(msg.data)) as RealtimeEvent;
        onEvent(parsed);
      } catch {
        // ignore malformed frame
      }
    };

    ws.onclose = () => {
      if (heartbeatTimer) {
        window.clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (closedByClient) return;
      onStatusChange(navigator.onLine ? 'reconnecting' : 'offline');
      const delay = Math.min(1000 * Math.pow(1.7, reconnectAttempts), 15_000);
      reconnectAttempts += 1;
      reconnectTimer = window.setTimeout(connect, delay);
    };
  };

  connect();

  return {
    send(payload: unknown) {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
      }
    },
    close() {
      closedByClient = true;
      if (heartbeatTimer) window.clearInterval(heartbeatTimer);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (ws) ws.close();
    },
  };
}
