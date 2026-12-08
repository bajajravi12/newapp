import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, createRealtimeSocket, setApiToken } from '../api/client';
import type {
  CallType,
  ConversationSummary,
  MessageRecord,
  MessageType,
  NotificationItem,
  PublicUser,
  RealtimeEvent,
  SystemAnnouncement,
  UserSettings,
} from '../../shared/types';

export interface ActiveCallSession {
  callId: string;
  conversationId: string;
  peerId: string;
  peerName: string;
  peerAvatarUrl: string | null;
  callType: CallType;
  direction: 'incoming' | 'outgoing';
  status: 'ringing' | 'connecting' | 'active';
  startedAt: number | null;
  micMuted: boolean;
  cameraEnabled: boolean;
  facingMode: 'user' | 'environment';
  turnConfigured: boolean;
  mediaError: string | null;
}

interface AppContextValue {
  loadingAuth: boolean;
  user: PublicUser | null;
  settings: UserSettings;
  wsStatus: 'connected' | 'reconnecting' | 'offline';
  browserOnline: boolean;
  conversations: ConversationSummary[];
  archivedConversations: ConversationSummary[];
  activeConversationId: string | null;
  activeConversation: ConversationSummary | null;
  messagesByConv: Record<string, MessageRecord[]>;
  hasMoreByConv: Record<string, boolean>;
  typingByConv: Record<string, string[]>;
  notifications: NotificationItem[];
  announcements: SystemAnnouncement[];
  activeCall: ActiveCallSession | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  toastMessage: string | null;
  setToastMessage: (msg: string | null) => void;

  // Auth actions
  setAuthSession: (user: PublicUser, token: string) => void;
  refreshSession: () => Promise<void>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
  updateLocalUser: (user: PublicUser) => void;
  updateSettings: (patch: Partial<UserSettings>) => Promise<void>;

  // Messaging actions
  selectConversation: (id: string | null) => Promise<void>;
  refreshConversations: () => Promise<void>;
  loadOlderMessages: (conversationId: string) => Promise<void>;
  sendMessage: (
    conversationId: string,
    payload: {
      content?: string;
      type?: MessageType;
      replyToId?: string | null;
      forwardedFromId?: string | null;
      attachmentId?: string | null;
      attachmentFile?: File | null;
      durationMs?: number;
    },
    onUploadProgress?: (pct: number) => void
  ) => Promise<void>;
  sendTyping: (conversationId: string, isTyping: boolean) => void;
  editMessage: (messageId: string, content: string) => Promise<void>;
  deleteMessage: (messageId: string, forEveryone: boolean) => Promise<void>;
  toggleReaction: (messageId: string, emoji: string) => Promise<void>;
  toggleStar: (messageId: string) => Promise<void>;
  togglePin: (messageId: string) => Promise<void>;
  markNotificationsRead: (id?: string) => Promise<void>;

  // Call actions
  startCall: (conversationId: string, peer: PublicUser, callType: CallType) => Promise<void>;
  acceptCall: () => Promise<void>;
  rejectCall: () => Promise<void>;
  endCall: () => Promise<void>;
  toggleMic: () => void;
  toggleCamera: () => void;
  switchCamera: () => Promise<void>;
}

const DEFAULT_SETTINGS: UserSettings = {
  theme: 'light',
  lastSeenVisibility: 'everyone',
  profilePhotoVisibility: 'everyone',
  readReceiptsEnabled: true,
  typingIndicatorsEnabled: true,
  desktopNotifications: true,
  soundNotifications: true,
};

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [wsStatus, setWsStatus] = useState<'connected' | 'reconnecting' | 'offline'>('offline');
  const [browserOnline, setBrowserOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [archivedConversations, setArchivedConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messagesByConv, setMessagesByConv] = useState<Record<string, MessageRecord[]>>({});
  const [hasMoreByConv, setHasMoreByConv] = useState<Record<string, boolean>>({});
  const [typingByConv, setTypingByConv] = useState<Record<string, string[]>>({});
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [announcements, setAnnouncements] = useState<SystemAnnouncement[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [activeCall, setActiveCall] = useState<ActiveCallSession | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);

  const socketRef = useRef<{ send: (p: unknown) => void; close: () => void } | null>(null);
  const peerConnRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const activeConvRef = useRef<string | null>(null);
  const activeCallRef = useRef<ActiveCallSession | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const lastSeqRef = useRef<Record<string, number>>({});
  const eventHandlerRef = useRef<(ev: RealtimeEvent) => void | Promise<void>>(() => {});

  activeConvRef.current = activeConversationId;
  activeCallRef.current = activeCall;

  // Theme application
  useEffect(() => {
    const root = document.documentElement;
    const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
    const shouldDark = settings.theme === 'dark' || (settings.theme === 'system' && prefersDark);
    root.classList.toggle('dark', shouldDark);
  }, [settings.theme]);

  // Browser online/offline listener
  useEffect(() => {
    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => {
      setBrowserOnline(false);
      setWsStatus('offline');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const refreshConversations = useCallback(async () => {
    if (!user) return;
    const [activeRes, archivedRes] = await Promise.all([
      api.listConversations(false),
      api.listConversations(true),
    ]);
    setConversations(activeRes.conversations);
    setArchivedConversations(archivedRes.conversations);
  }, [user]);

  const cleanupCallMedia = useCallback(() => {
    if (peerConnRef.current) {
      peerConnRef.current.close();
      peerConnRef.current = null;
    }
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        track.stop();
      }
      localStreamRef.current = null;
    }
    setLocalStream(null);
    setRemoteStream(null);
    pendingIceRef.current = [];
  }, []);

  const setupPeerConnection = useCallback(
    async (callId: string, peerId: string, conversationId: string, callType: CallType, facing: 'user' | 'environment' = 'user') => {
      cleanupCallMedia();
      let iceServers: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
      let turnConfigured = false;
      try {
        const cfg = await api.getIceConfig();
        iceServers = cfg.iceServers;
        turnConfigured = cfg.turnConfigured;
      } catch {
        // fallback STUN
      }

      const pc = new RTCPeerConnection({ iceServers });
      peerConnRef.current = pc;

      pc.onicecandidate = (ev) => {
        if (ev.candidate && socketRef.current) {
          socketRef.current.send({
            type: 'call:signal',
            callId,
            toUserId: peerId,
            conversationId,
            callType,
            signalType: 'ice',
            payload: ev.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (ev) => {
        if (ev.streams[0]) {
          setRemoteStream(ev.streams[0]);
        }
      };

      let mediaError: string | null = null;
      try {
        if (navigator.mediaDevices?.getUserMedia) {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: callType === 'video' ? { facingMode: facing } : false,
          });
          localStreamRef.current = stream;
          setLocalStream(stream);
          for (const track of stream.getTracks()) {
            pc.addTrack(track, stream);
          }
        } else {
          mediaError = 'Camera/microphone unavailable in this browser environment.';
        }
      } catch {
        mediaError = 'Microphone or camera permission denied or unavailable.';
      }

      return { pc, turnConfigured, mediaError };
    },
    [cleanupCallMedia]
  );

  const handleRealtimeEvent = useCallback(
    async (ev: RealtimeEvent) => {
      if (ev.type === 'connected') {
        // Incremental missed-event sync for currently active conversation
        const convId = activeConvRef.current;
        if (convId) {
          const lastSeq = lastSeqRef.current[convId] ?? 0;
          try {
            const { messages } = await api.listMessages(convId, { afterSeq: lastSeq, limit: 100 });
            if (messages.length > 0) {
              setMessagesByConv((prev) => {
                const existing = prev[convId] ?? [];
                const seen = new Set(existing.map((m) => m.id));
                const merged = [...existing];
                for (const m of messages) {
                  if (!seen.has(m.id)) merged.push(m);
                }
                merged.sort((a, b) => a.seq - b.seq);
                lastSeqRef.current[convId] = merged[merged.length - 1]?.seq ?? lastSeq;
                return { ...prev, [convId]: merged };
              });
            }
          } catch {
            // ignore sync error
          }
        }
        return;
      }

      if (ev.type === 'message:new') {
        const msg = ev.message;
        lastSeqRef.current[ev.conversationId] = Math.max(lastSeqRef.current[ev.conversationId] ?? 0, msg.seq);

        setMessagesByConv((prev) => {
          const list = prev[ev.conversationId] ?? [];
          if (list.some((m) => m.id === msg.id || m.clientMessageId === msg.clientMessageId)) {
            return {
              ...prev,
              [ev.conversationId]: list.map((m) =>
                m.id === msg.id || m.clientMessageId === msg.clientMessageId ? msg : m
              ),
            };
          }
          return { ...prev, [ev.conversationId]: [...list, msg] };
        });

        setConversations((prev) => {
          const idx = prev.findIndex((c) => c.id === ev.conversationId);
          if (idx === -1) {
            void refreshConversations();
            return prev;
          }
          const target = prev[idx];
          const isOpen = activeConvRef.current === ev.conversationId;
          const isOwn = msg.senderId === user?.id;
          const updated: ConversationSummary = {
            ...target,
            lastMessageId: msg.id,
            lastMessagePreview: msg.content || 'Attachment',
            lastMessageAt: msg.createdAt,
            unreadCount: isOpen || isOwn ? 0 : target.unreadCount + 1,
          };
          return [updated, ...prev.filter((_, i) => i !== idx)];
        });

        if (activeConvRef.current === ev.conversationId && msg.senderId !== user?.id) {
          void api.markRead(ev.conversationId, msg.seq);
        }

        // Browser notification if enabled and tab not focused
        if (
          msg.senderId !== user?.id &&
          settings.desktopNotifications &&
          typeof Notification !== 'undefined' &&
          Notification.permission === 'granted' &&
          (document.hidden || activeConvRef.current !== ev.conversationId)
        ) {
          try {
            new Notification(msg.senderDisplayName, { body: msg.content || 'Sent an attachment' });
          } catch {
            // ignore
          }
        }
        return;
      }

      if (ev.type === 'message:updated') {
        setMessagesByConv((prev) => ({
          ...prev,
          [ev.conversationId]: (prev[ev.conversationId] ?? []).map((m) =>
            m.id === ev.message.id ? ev.message : m
          ),
        }));
        return;
      }

      if (ev.type === 'message:deleted') {
        setMessagesByConv((prev) => ({
          ...prev,
          [ev.conversationId]: (prev[ev.conversationId] ?? []).map((m) =>
            m.id === ev.messageId
              ? { ...m, deletedForEveryone: true, content: 'This message was deleted', attachment: null }
              : m
          ),
        }));
        return;
      }

      if (ev.type === 'message:reaction') {
        setMessagesByConv((prev) => ({
          ...prev,
          [ev.conversationId]: (prev[ev.conversationId] ?? []).map((m) =>
            m.id === ev.messageId
              ? {
                  ...m,
                  reactions: ev.reactions.map((r) => ({
                    ...r,
                    reactedByMe: r.userIds.includes(user?.id ?? ''),
                  })),
                }
              : m
          ),
        }));
        return;
      }

      if (ev.type === 'message:pinned') {
        setMessagesByConv((prev) => ({
          ...prev,
          [ev.conversationId]: (prev[ev.conversationId] ?? []).map((m) =>
            m.id === ev.messageId ? { ...m, isPinned: ev.pinned } : m
          ),
        }));
        return;
      }

      if (ev.type === 'receipt:update') {
        const idSet = new Set(ev.messageIds);
        setMessagesByConv((prev) => ({
          ...prev,
          [ev.conversationId]: (prev[ev.conversationId] ?? []).map((m) =>
            idSet.has(m.id) ? { ...m, receiptStatus: ev.status } : m
          ),
        }));
        return;
      }

      if (ev.type === 'typing') {
        if (!settings.typingIndicatorsEnabled) return;
        setTypingByConv((prev) => {
          const cur = new Set(prev[ev.conversationId] ?? []);
          if (ev.isTyping) cur.add(ev.displayName);
          else cur.delete(ev.displayName);
          return { ...prev, [ev.conversationId]: Array.from(cur) };
        });
        return;
      }

      if (ev.type === 'presence') {
        setConversations((prev) =>
          prev.map((c) =>
            c.otherUser && c.otherUser.id === ev.userId
              ? { ...c, otherUser: { ...c.otherUser, isOnline: ev.isOnline, lastSeenAt: ev.lastSeenAt } }
              : c
          )
        );
        return;
      }

      if (ev.type === 'notification:new') {
        setNotifications((prev) => [ev.notification, ...prev]);
        return;
      }

      if (ev.type === 'call:signal') {
        if (ev.signalType === 'invite') {
          const conv = conversations.find((c) => c.id === ev.conversationId);
          setActiveCall({
            callId: ev.callId,
            conversationId: ev.conversationId,
            peerId: ev.fromUserId,
            peerName: conv?.otherUser?.displayName ?? conv?.title ?? 'Incoming Caller',
            peerAvatarUrl: conv?.otherUser?.avatarUrl ?? conv?.avatarUrl ?? null,
            callType: ev.callType,
            direction: 'incoming',
            status: 'ringing',
            startedAt: null,
            micMuted: false,
            cameraEnabled: ev.callType === 'video',
            facingMode: 'user',
            turnConfigured: false,
            mediaError: null,
          });
        } else if (ev.signalType === 'accept') {
          setActiveCall((prev) =>
            prev && prev.callId === ev.callId ? { ...prev, status: 'connecting', startedAt: Date.now() } : prev
          );
          const pc = peerConnRef.current;
          if (pc) {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            socketRef.current?.send({
              type: 'call:signal',
              callId: ev.callId,
              toUserId: ev.fromUserId,
              conversationId: ev.conversationId,
              callType: ev.callType,
              signalType: 'offer',
              payload: offer,
            });
          }
        } else if (ev.signalType === 'offer' && ev.payload) {
          const pc = peerConnRef.current;
          if (pc) {
            await pc.setRemoteDescription(new RTCSessionDescription(ev.payload as RTCSessionDescriptionInit));
            for (const cand of pendingIceRef.current) {
              await pc.addIceCandidate(new RTCIceCandidate(cand));
            }
            pendingIceRef.current = [];
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            socketRef.current?.send({
              type: 'call:signal',
              callId: ev.callId,
              toUserId: ev.fromUserId,
              conversationId: ev.conversationId,
              callType: ev.callType,
              signalType: 'answer',
              payload: answer,
            });
            setActiveCall((prev) =>
              prev && prev.callId === ev.callId ? { ...prev, status: 'active', startedAt: prev.startedAt ?? Date.now() } : prev
            );
          }
        } else if (ev.signalType === 'answer' && ev.payload) {
          const pc = peerConnRef.current;
          if (pc) {
            await pc.setRemoteDescription(new RTCSessionDescription(ev.payload as RTCSessionDescriptionInit));
            for (const cand of pendingIceRef.current) {
              await pc.addIceCandidate(new RTCIceCandidate(cand));
            }
            pendingIceRef.current = [];
            setActiveCall((prev) =>
              prev && prev.callId === ev.callId ? { ...prev, status: 'active', startedAt: prev.startedAt ?? Date.now() } : prev
            );
          }
        } else if (ev.signalType === 'ice' && ev.payload) {
          const pc = peerConnRef.current;
          if (pc && pc.remoteDescription) {
            await pc.addIceCandidate(new RTCIceCandidate(ev.payload as RTCIceCandidateInit));
          } else {
            pendingIceRef.current.push(ev.payload as RTCIceCandidateInit);
          }
        } else if (ev.signalType === 'reject' || ev.signalType === 'end') {
          cleanupCallMedia();
          setActiveCall(null);
          setToastMessage(ev.signalType === 'reject' ? 'Call declined.' : 'Call ended.');
        }
      }
    },
    [user?.id, settings.desktopNotifications, settings.typingIndicatorsEnabled, conversations, refreshConversations, cleanupCallMedia]
  );

  eventHandlerRef.current = handleRealtimeEvent;

  // Connect WebSocket whenever authenticated user ID + token are active
  useEffect(() => {
    const userId = user?.id;
    if (!userId || !token) {
      if (socketRef.current) {
        socketRef.current.close();
        socketRef.current = null;
      }
      return;
    }
    const sock = createRealtimeSocket(
      token,
      (ev) => {
        void eventHandlerRef.current(ev);
      },
      setWsStatus
    );
    socketRef.current = sock;
    return () => {
      sock.close();
      socketRef.current = null;
    };
  }, [user?.id, token]);

  const loadWorkspaceData = useCallback(async () => {
    try {
      const [convRes, archRes, notifRes, annRes] = await Promise.all([
        api.listConversations(false),
        api.listConversations(true),
        api.listNotifications(),
        api.listAnnouncements(),
      ]);
      setConversations(convRes.conversations);
      setArchivedConversations(archRes.conversations);
      setNotifications(notifRes.notifications);
      setAnnouncements(annRes.announcements);
    } catch {
      // handled gracefully
    }
  }, []);

  const refreshSession = useCallback(async () => {
    setLoadingAuth(true);
    try {
      const data = await api.me();
      if (data.authenticated === false || !data.user) {
        setUser(null);
        setToken(null);
        setApiToken(null);
      } else {
        setUser(data.user);
        if (data.settings) setSettings(data.settings);
        if (data.token) {
          setToken(data.token);
          setApiToken(data.token);
        }
      }
    } catch {
      setUser(null);
      setToken(null);
      setApiToken(null);
    } finally {
      setLoadingAuth(false);
    }
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  useEffect(() => {
    if (user) {
      void loadWorkspaceData();
    }
  }, [user, loadWorkspaceData]);

  const setAuthSession = useCallback((nextUser: PublicUser, nextToken: string) => {
    setApiToken(nextToken);
    setToken(nextToken);
    setUser(nextUser);
    setLoadingAuth(false);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    cleanupCallMedia();
    setActiveCall(null);
    setApiToken(null);
    setToken(null);
    setUser(null);
    setConversations([]);
    setMessagesByConv({});
    setActiveConversationId(null);
  }, [cleanupCallMedia]);

  const logoutAll = useCallback(async () => {
    try {
      await api.logoutAll();
    } catch {
      // ignore
    }
    cleanupCallMedia();
    setActiveCall(null);
    setApiToken(null);
    setToken(null);
    setUser(null);
    setConversations([]);
    setMessagesByConv({});
    setActiveConversationId(null);
  }, [cleanupCallMedia]);

  const updateLocalUser = useCallback((u: PublicUser) => setUser(u), []);

  const updateSettings = useCallback(async (patch: Partial<UserSettings>) => {
    const res = await api.updateSettings(patch);
    setSettings(res.settings);
  }, []);

  const selectConversation = useCallback(async (id: string | null) => {
    setActiveConversationId(id);
    if (!id) return;
    try {
      const { messages, hasMore } = await api.listMessages(id, { limit: 40 });
      setMessagesByConv((prev) => ({ ...prev, [id]: messages }));
      setHasMoreByConv((prev) => ({ ...prev, [id]: hasMore }));
      const maxSeq = messages[messages.length - 1]?.seq ?? 0;
      lastSeqRef.current[id] = maxSeq;

      await api.markRead(id, maxSeq);
      setConversations((prev) =>
        prev.map((c) => (c.id === id ? { ...c, unreadCount: 0, lastReadSeq: Math.max(c.lastReadSeq, maxSeq) } : c))
      );
    } catch {
      setToastMessage('Could not load conversation messages.');
    }
  }, []);

  const loadOlderMessages = useCallback(
    async (conversationId: string) => {
      const current = messagesByConv[conversationId] ?? [];
      const firstSeq = current[0]?.seq;
      if (!firstSeq) return;
      const { messages, hasMore } = await api.listMessages(conversationId, { beforeSeq: firstSeq, limit: 40 });
      setHasMoreByConv((prev) => ({ ...prev, [conversationId]: hasMore }));
      setMessagesByConv((prev) => {
        const existing = prev[conversationId] ?? [];
        const seen = new Set(existing.map((m) => m.id));
        const prepended = messages.filter((m) => !seen.has(m.id));
        return { ...prev, [conversationId]: [...prepended, ...existing] };
      });
    },
    [messagesByConv]
  );

  const sendMessage = useCallback(
    async (
      conversationId: string,
      payload: {
        content?: string;
        type?: MessageType;
        replyToId?: string | null;
        forwardedFromId?: string | null;
        attachmentId?: string | null;
        attachmentFile?: File | null;
        durationMs?: number;
      },
      onUploadProgress?: (pct: number) => void
    ) => {
      if (!user) return;
      const clientMessageId =
        typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `cmsg_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

      let attachmentId = payload.attachmentId ?? null;
      if (payload.attachmentFile) {
        const uploaded = await api.uploadAttachment(
          payload.attachmentFile,
          conversationId,
          onUploadProgress,
          payload.durationMs
        );
        attachmentId = uploaded.attachment.id;
      }

      // Optimistic pending message (never marked delivered/read until server confirms!)
      const tempId = `pending_${clientMessageId}`;
      const optimistic: MessageRecord = {
        id: tempId,
        conversationId,
        senderId: user.id,
        senderUsername: user.username,
        senderDisplayName: user.displayName,
        senderAvatarUrl: user.avatarUrl,
        clientMessageId,
        seq: (lastSeqRef.current[conversationId] ?? 0) + 0.5,
        type: payload.type ?? 'text',
        content: payload.content ?? '',
        replyToId: payload.replyToId ?? null,
        forwardedFromId: payload.forwardedFromId ?? null,
        attachment: null,
        isEdited: false,
        editedAt: null,
        deletedForEveryone: false,
        isStarred: false,
        isPinned: false,
        reactions: [],
        receiptStatus: 'sent',
        createdAt: Date.now(),
      };

      setMessagesByConv((prev) => ({
        ...prev,
        [conversationId]: [...(prev[conversationId] ?? []), optimistic],
      }));

      try {
        const { message } = await api.sendMessage(conversationId, {
          clientMessageId,
          type: payload.type,
          content: payload.content,
          replyToId: payload.replyToId,
          forwardedFromId: payload.forwardedFromId,
          attachmentId,
        });
        lastSeqRef.current[conversationId] = Math.max(lastSeqRef.current[conversationId] ?? 0, message.seq);
        setMessagesByConv((prev) => {
          const list = prev[conversationId] ?? [];
          const withoutDup = list.filter((m) => m.id !== tempId && m.id !== message.id);
          return { ...prev, [conversationId]: [...withoutDup, message].sort((a, b) => a.seq - b.seq) };
        });
        setConversations((prev) => {
          const idx = prev.findIndex((c) => c.id === conversationId);
          if (idx === -1) return prev;
          const updated: ConversationSummary = {
            ...prev[idx],
            lastMessageId: message.id,
            lastMessagePreview: message.content || 'Attachment',
            lastMessageAt: message.createdAt,
          };
          return [updated, ...prev.filter((_, i) => i !== idx)];
        });
      } catch (err) {
        // Rollback optimistic message on server rejection
        setMessagesByConv((prev) => ({
          ...prev,
          [conversationId]: (prev[conversationId] ?? []).filter((m) => m.id !== tempId),
        }));
        throw err;
      }
    },
    [user]
  );

  const sendTyping = useCallback((conversationId: string, isTyping: boolean) => {
    socketRef.current?.send({ type: 'typing', conversationId, isTyping });
  }, []);

  const editMessage = useCallback(async (messageId: string, content: string) => {
    const { message } = await api.editMessage(messageId, content);
    setMessagesByConv((prev) => ({
      ...prev,
      [message.conversationId]: (prev[message.conversationId] ?? []).map((m) =>
        m.id === message.id ? message : m
      ),
    }));
  }, []);

  const deleteMessage = useCallback(async (messageId: string, forEveryone: boolean) => {
    await api.deleteMessage(messageId, forEveryone);
    setMessagesByConv((prev) => {
      const next: Record<string, MessageRecord[]> = {};
      for (const [cid, list] of Object.entries(prev)) {
        next[cid] = forEveryone
          ? list.map((m) =>
              m.id === messageId ? { ...m, deletedForEveryone: true, content: 'This message was deleted', attachment: null } : m
            )
          : list.filter((m) => m.id !== messageId);
      }
      return next;
    });
  }, []);

  const toggleReaction = useCallback(async (messageId: string, emoji: string) => {
    const { reactions } = await api.toggleReaction(messageId, emoji);
    setMessagesByConv((prev) => {
      const next: Record<string, MessageRecord[]> = {};
      for (const [cid, list] of Object.entries(prev)) {
        next[cid] = list.map((m) => (m.id === messageId ? { ...m, reactions } : m));
      }
      return next;
    });
  }, []);

  const toggleStar = useCallback(async (messageId: string) => {
    const { starred } = await api.toggleStar(messageId);
    setMessagesByConv((prev) => {
      const next: Record<string, MessageRecord[]> = {};
      for (const [cid, list] of Object.entries(prev)) {
        next[cid] = list.map((m) => (m.id === messageId ? { ...m, isStarred: starred } : m));
      }
      return next;
    });
  }, []);

  const togglePin = useCallback(async (messageId: string) => {
    const { pinned } = await api.togglePin(messageId);
    setMessagesByConv((prev) => {
      const next: Record<string, MessageRecord[]> = {};
      for (const [cid, list] of Object.entries(prev)) {
        next[cid] = list.map((m) => (m.id === messageId ? { ...m, isPinned: pinned } : m));
      }
      return next;
    });
  }, []);

  const markNotificationsRead = useCallback(async (id?: string) => {
    await api.markNotificationsRead(id);
    setNotifications((prev) =>
      prev.map((n) => (!id || n.id === id ? { ...n, isRead: true } : n))
    );
  }, []);

  const startCall = useCallback(
    async (conversationId: string, peer: PublicUser, callType: CallType) => {
      const callId = `call_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const { turnConfigured, mediaError } = await setupPeerConnection(callId, peer.id, conversationId, callType);
      setActiveCall({
        callId,
        conversationId,
        peerId: peer.id,
        peerName: peer.displayName,
        peerAvatarUrl: peer.avatarUrl,
        callType,
        direction: 'outgoing',
        status: 'ringing',
        startedAt: null,
        micMuted: false,
        cameraEnabled: callType === 'video',
        facingMode: 'user',
        turnConfigured,
        mediaError,
      });

      socketRef.current?.send({
        type: 'call:signal',
        callId,
        toUserId: peer.id,
        conversationId,
        callType,
        signalType: 'invite',
      });
    },
    [setupPeerConnection]
  );

  const acceptCall = useCallback(async () => {
    const cur = activeCallRef.current;
    if (!cur) return;
    const { turnConfigured, mediaError } = await setupPeerConnection(
      cur.callId,
      cur.peerId,
      cur.conversationId,
      cur.callType
    );
    setActiveCall((prev) =>
      prev ? { ...prev, status: 'connecting', turnConfigured, mediaError, startedAt: Date.now() } : null
    );
    socketRef.current?.send({
      type: 'call:signal',
      callId: cur.callId,
      toUserId: cur.peerId,
      conversationId: cur.conversationId,
      callType: cur.callType,
      signalType: 'accept',
    });
  }, [setupPeerConnection]);

  const rejectCall = useCallback(async () => {
    const cur = activeCallRef.current;
    if (!cur) return;
    socketRef.current?.send({
      type: 'call:signal',
      callId: cur.callId,
      toUserId: cur.peerId,
      conversationId: cur.conversationId,
      callType: cur.callType,
      signalType: 'reject',
    });
    cleanupCallMedia();
    setActiveCall(null);
  }, [cleanupCallMedia]);

  const endCall = useCallback(async () => {
    const cur = activeCallRef.current;
    if (cur) {
      socketRef.current?.send({
        type: 'call:signal',
        callId: cur.callId,
        toUserId: cur.peerId,
        conversationId: cur.conversationId,
        callType: cur.callType,
        signalType: 'end',
      });
      await api.updateCall(cur.callId, 'ended').catch(() => {});
    }
    cleanupCallMedia();
    setActiveCall(null);
  }, [cleanupCallMedia]);

  const toggleMic = useCallback(() => {
    const stream = localStreamRef.current;
    if (stream) {
      for (const track of stream.getAudioTracks()) {
        track.enabled = !track.enabled;
      }
    }
    setActiveCall((prev) => (prev ? { ...prev, micMuted: !prev.micMuted } : null));
  }, []);

  const toggleCamera = useCallback(() => {
    const stream = localStreamRef.current;
    if (stream) {
      for (const track of stream.getVideoTracks()) {
        track.enabled = !track.enabled;
      }
    }
    setActiveCall((prev) => (prev ? { ...prev, cameraEnabled: !prev.cameraEnabled } : null));
  }, []);

  const switchCamera = useCallback(async () => {
    const cur = activeCallRef.current;
    if (!cur || cur.callType !== 'video' || !navigator.mediaDevices?.getUserMedia) return;
    const nextFacing = cur.facingMode === 'user' ? 'environment' : 'user';
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: nextFacing },
      });
      const newVideoTrack = nextStream.getVideoTracks()[0];
      if (newVideoTrack && peerConnRef.current) {
        const sender = peerConnRef.current.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) await sender.replaceTrack(newVideoTrack);
      }
      if (localStreamRef.current) {
        for (const old of localStreamRef.current.getVideoTracks()) {
          old.stop();
          localStreamRef.current.removeTrack(old);
        }
        if (newVideoTrack) localStreamRef.current.addTrack(newVideoTrack);
        setLocalStream(new MediaStream(localStreamRef.current.getTracks()));
      }
      setActiveCall((prev) => (prev ? { ...prev, facingMode: nextFacing } : null));
    } catch {
      setToastMessage('Camera switching is not supported on this device.');
    }
  }, []);

  const activeConversation = useMemo(
    () =>
      conversations.find((c) => c.id === activeConversationId) ??
      archivedConversations.find((c) => c.id === activeConversationId) ??
      null,
    [conversations, archivedConversations, activeConversationId]
  );

  const value: AppContextValue = {
    loadingAuth,
    user,
    settings,
    wsStatus,
    browserOnline,
    conversations,
    archivedConversations,
    activeConversationId,
    activeConversation,
    messagesByConv,
    hasMoreByConv,
    typingByConv,
    notifications,
    announcements,
    activeCall,
    localStream,
    remoteStream,
    toastMessage,
    setToastMessage,
    setAuthSession,
    refreshSession,
    logout,
    logoutAll,
    updateLocalUser,
    updateSettings,
    selectConversation,
    refreshConversations,
    loadOlderMessages,
    sendMessage,
    sendTyping,
    editMessage,
    deleteMessage,
    toggleReaction,
    toggleStar,
    togglePin,
    markNotificationsRead,
    startCall,
    acceptCall,
    rejectCall,
    endCall,
    toggleMic,
    toggleCamera,
    switchCamera,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
