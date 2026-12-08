export type UserStatus = 'active' | 'suspended';
export type AdminRole = 'super_admin' | 'moderator';
export type ThemePreference = 'light' | 'dark' | 'system';
export type VisibilitySetting = 'everyone' | 'contacts' | 'nobody';

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string;
  isOnline: boolean;
  lastSeenAt: number | null;
  status: UserStatus;
  createdAt: number;
  adminRole?: AdminRole | null;
}

export interface UserSettings {
  theme: ThemePreference;
  lastSeenVisibility: VisibilitySetting;
  profilePhotoVisibility: VisibilitySetting;
  readReceiptsEnabled: boolean;
  typingIndicatorsEnabled: boolean;
  desktopNotifications: boolean;
  soundNotifications: boolean;
}

export interface SessionInfo {
  id: string;
  deviceName: string;
  ipAddress: string;
  userAgent: string;
  createdAt: number;
  lastActiveAt: number;
  expiresAt: number;
  isCurrent: boolean;
}

export type ConversationType = 'direct' | 'group' | 'saved';
export type GroupRole = 'owner' | 'admin' | 'member';

export interface ConversationSummary {
  id: string;
  type: ConversationType;
  title: string;
  avatarUrl: string | null;
  unreadCount: number;
  lastReadSeq: number;
  mutedUntil: number | null;
  isArchived: boolean;
  lastMessageId: string | null;
  lastMessagePreview: string | null;
  lastMessageAt: number | null;
  otherUser?: PublicUser | null;
  group?: GroupMetadata | null;
  memberCount?: number;
}

export interface GroupMetadata {
  id: string;
  conversationId: string;
  name: string;
  description: string;
  avatarUrl: string | null;
  inviteCode: string;
  requireApproval: boolean;
  onlyAdminsPost: boolean;
  announcement: string | null;
  announcementUpdatedAt: number | null;
  myRole: GroupRole;
  createdBy: string;
  createdAt: number;
}

export interface GroupMemberInfo {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  isOnline: boolean;
  role: GroupRole;
  status: 'active' | 'pending' | 'removed';
  joinedAt: number;
}

export type MessageType =
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'voice'
  | 'document'
  | 'system'
  | 'call';

export type ReceiptStatus = 'sent' | 'delivered' | 'read';

export interface AttachmentInfo {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationMs?: number | null;
  width?: number | null;
  height?: number | null;
  url: string;
}

export interface ReactionSummary {
  emoji: string;
  count: number;
  reactedByMe: boolean;
  userIds: string[];
}

export interface MessageReplyPreview {
  id: string;
  senderId: string;
  senderName: string;
  type: MessageType;
  content: string;
  deletedForEveryone: boolean;
}

export interface MessageRecord {
  id: string;
  conversationId: string;
  senderId: string;
  senderUsername: string;
  senderDisplayName: string;
  senderAvatarUrl: string | null;
  clientMessageId: string;
  seq: number;
  type: MessageType;
  content: string;
  replyToId: string | null;
  replyTo?: MessageReplyPreview | null;
  forwardedFromId: string | null;
  attachment?: AttachmentInfo | null;
  isEdited: boolean;
  editedAt: number | null;
  deletedForEveryone: boolean;
  isStarred: boolean;
  isPinned: boolean;
  reactions: ReactionSummary[];
  receiptStatus: ReceiptStatus;
  readByCount?: number;
  createdAt: number;
}

export interface NotificationItem {
  id: string;
  type: 'message' | 'group' | 'call' | 'system';
  title: string;
  body: string;
  conversationId: string | null;
  actorId: string | null;
  isRead: boolean;
  createdAt: number;
}

export type CallType = 'voice' | 'video';
export type CallStatus = 'ringing' | 'active' | 'ended' | 'missed' | 'rejected';

export interface CallRecord {
  id: string;
  conversationId: string;
  callerId: string;
  calleeId: string;
  peerName: string;
  peerUsername: string;
  peerAvatarUrl: string | null;
  direction: 'incoming' | 'outgoing';
  callType: CallType;
  status: CallStatus;
  startedAt: number;
  answeredAt: number | null;
  endedAt: number | null;
  durationSec: number;
}

export interface AdminDashboardStats {
  totalUsers: number;
  activeUsers: number;
  onlineUsers: number;
  suspendedUsers: number;
  totalConversations: number;
  totalGroups: number;
  totalMessages: number;
  messagesLast24h: number;
  totalAttachments: number;
  storageBytes: number;
  openReports: number;
  activeAnnouncements: number;
}

export interface ReportRecord {
  id: string;
  reporterUsername: string;
  targetUsername: string | null;
  targetUserId: string | null;
  conversationId: string | null;
  messageId: string | null;
  reason: string;
  status: 'open' | 'reviewed' | 'resolved' | 'dismissed';
  resolutionNote: string | null;
  createdAt: number;
}

export interface AuditLogRecord {
  id: string;
  actorId: string | null;
  actorUsername: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  detailsJson: string | null;
  requestId: string | null;
  createdAt: number;
}

export interface SystemAnnouncement {
  id: string;
  title: string;
  body: string;
  createdBy: string;
  active: boolean;
  createdAt: number;
}

export type RealtimeEvent =
  | { type: 'connected'; userId: string; serverTime: number }
  | { type: 'pong'; serverTime: number }
  | { type: 'message:new'; conversationId: string; message: MessageRecord }
  | { type: 'message:updated'; conversationId: string; message: MessageRecord }
  | { type: 'message:deleted'; conversationId: string; messageId: string; forEveryone: boolean }
  | { type: 'message:reaction'; conversationId: string; messageId: string; reactions: ReactionSummary[] }
  | { type: 'message:pinned'; conversationId: string; messageId: string; pinned: boolean }
  | { type: 'receipt:update'; conversationId: string; messageIds: string[]; userId: string; status: ReceiptStatus; lastReadSeq: number }
  | { type: 'typing'; conversationId: string; userId: string; displayName: string; isTyping: boolean }
  | { type: 'presence'; userId: string; isOnline: boolean; lastSeenAt: number }
  | { type: 'conversation:updated'; conversationId: string }
  | { type: 'notification:new'; notification: NotificationItem }
  | { type: 'call:signal'; callId: string; fromUserId: string; toUserId: string; conversationId: string; callType: CallType; signalType: 'invite' | 'accept' | 'reject' | 'end' | 'offer' | 'answer' | 'ice'; payload?: unknown };
