import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Download,
  Mic,
  MicOff,
  PhoneIncoming,
  PhoneOff,
  RefreshCw,
  Search,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { api, ApiError } from '../api/client';
import { useApp } from '../context/AppContext';
import { Avatar } from './Avatar';
import type { AttachmentInfo, MessageRecord, PublicUser } from '../../shared/types';

export function NewDirectChatModal({ onClose }: { onClose: () => void }) {
  const { refreshConversations, selectConversation, setToastMessage } = useApp();
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    void api
      .searchUsers(query)
      .then((res) => setUsers(res.users))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [query]);

  const startChat = async (target: PublicUser) => {
    try {
      const { conversation } = await api.createDirectConversation(target.id);
      await refreshConversations();
      await selectConversation(conversation.id);
      onClose();
    } catch (err) {
      setToastMessage(err instanceof ApiError ? err.message : 'Unable to start conversation.');
    }
  };

  return (
    <ModalFrame title="Start a direct message" onClose={onClose}>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="search"
          autoFocus
          placeholder="Search users by @username or name..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        />
      </div>

      <div className="mt-4 max-h-80 space-y-1 overflow-y-auto">
        {loading ? (
          <p className="py-8 text-center text-xs text-slate-500">Searching directory...</p>
        ) : users.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-500">No matching users found.</p>
        ) : (
          users.map((u) => (
            <button
              key={u.id}
              type="button"
              onClick={() => void startChat(u)}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-900"
            >
              <Avatar name={u.displayName} src={u.avatarUrl} size="sm" isOnline={u.isOnline} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">{u.displayName}</p>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                  @{u.username} {u.bio ? `· ${u.bio}` : ''}
                </p>
              </div>
            </button>
          ))
        )}
      </div>
    </ModalFrame>
  );
}

export function GroupCreateOrJoinModal({ onClose }: { onClose: () => void }) {
  const { refreshConversations, selectConversation, setToastMessage } = useApp();
  const [tab, setTab] = useState<'create' | 'join'>('create');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [onlyAdminsPost, setOnlyAdminsPost] = useState(false);
  const [requireApproval, setRequireApproval] = useState(false);
  const [directoryUsers, setDirectoryUsers] = useState<PublicUser[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [inviteCode, setInviteCode] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    void api.searchUsers('').then((res) => setDirectoryUsers(res.users)).catch(() => {});
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const { conversation } = await api.createGroup({
        name: name.trim(),
        description: description.trim(),
        memberIds: Array.from(selectedIds),
        onlyAdminsPost,
        requireApproval,
      });
      await refreshConversations();
      await selectConversation(conversation.id);
      onClose();
    } catch (err) {
      setToastMessage(err instanceof ApiError ? err.message : 'Failed to create group.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await api.joinGroup(inviteCode.trim());
      await refreshConversations();
      if (res.status === 'joined') {
        await selectConversation(res.conversationId);
        setToastMessage(`Joined ${res.groupName}.`);
      } else {
        setToastMessage(`Join request sent to ${res.groupName}.`);
      }
      onClose();
    } catch (err) {
      setToastMessage(err instanceof ApiError ? err.message : 'Invalid invite code.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalFrame title="Groups" onClose={onClose}>
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
        <button
          type="button"
          onClick={() => setTab('create')}
          className={`rounded-lg py-1.5 text-xs font-semibold ${
            tab === 'create' ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Create group
        </button>
        <button
          type="button"
          onClick={() => setTab('join')}
          className={`rounded-lg py-1.5 text-xs font-semibold ${
            tab === 'join' ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          Join with invite
        </button>
      </div>

      {tab === 'create' ? (
        <form onSubmit={handleCreate} className="mt-4 space-y-3">
          <div>
            <label htmlFor="grp-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Group name
            </label>
            <input
              id="grp-name"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Engineering Core"
              className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
          </div>
          <div>
            <label htmlFor="grp-desc" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Description
            </label>
            <input
              id="grp-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Topic or purpose"
              className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
          </div>
          <div className="space-y-1.5 pt-1">
            <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300">
              <span>Only admins can send messages</span>
              <input type="checkbox" checked={onlyAdminsPost} onChange={(e) => setOnlyAdminsPost(e.target.checked)} />
            </label>
            <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300">
              <span>Require admin approval for invite links</span>
              <input type="checkbox" checked={requireApproval} onChange={(e) => setRequireApproval(e.target.checked)} />
            </label>
          </div>
          <div>
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">Add initial members</p>
            <div className="mt-1.5 max-h-36 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2 dark:border-slate-800">
              {directoryUsers.map((u) => (
                <label key={u.id} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-xs hover:bg-slate-50 dark:hover:bg-slate-900">
                  <input
                    type="checkbox"
                    checked={selectedIds.has(u.id)}
                    onChange={() =>
                      setSelectedIds((prev) => {
                        const n = new Set(prev);
                        if (n.has(u.id)) n.delete(u.id);
                        else n.add(u.id);
                        return n;
                      })
                    }
                  />
                  <span className="font-medium">{u.displayName}</span>
                  <span className="text-slate-400">@{u.username}</span>
                </label>
              ))}
            </div>
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {submitting ? 'Creating...' : 'Create group'}
          </button>
        </form>
      ) : (
        <form onSubmit={handleJoin} className="mt-4 space-y-4">
          <div>
            <label htmlFor="grp-invite" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Group invite code
            </label>
            <input
              id="grp-invite"
              required
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              placeholder="e.g. AARVILAUNCH26"
              className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 font-mono text-sm uppercase dark:border-slate-700 dark:bg-slate-900"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {submitting ? 'Joining...' : 'Join group'}
          </button>
        </form>
      )}
    </ModalFrame>
  );
}

export function ForwardMessageModal({
  message,
  onClose,
}: {
  message: MessageRecord;
  onClose: () => void;
}) {
  const { conversations, sendMessage, setToastMessage } = useApp();

  const forwardTo = async (convId: string) => {
    await sendMessage(convId, {
      type: message.type,
      content: message.content,
      forwardedFromId: message.id,
      attachmentId: message.attachment?.id ?? null,
    });
    setToastMessage('Message forwarded.');
    onClose();
  };

  return (
    <ModalFrame title="Forward message to..." onClose={onClose}>
      <div className="mb-3 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-900 dark:text-slate-300">
        {message.content || message.attachment?.fileName || 'Attachment'}
      </div>
      <div className="max-h-72 space-y-1 overflow-y-auto">
        {conversations.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => void forwardTo(c.id)}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-900"
          >
            <Avatar name={c.title} src={c.avatarUrl} size="sm" kind={c.type} />
            <span className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">{c.title}</span>
          </button>
        ))}
      </div>
    </ModalFrame>
  );
}

export function ReportModal({
  message,
  onClose,
}: {
  message: MessageRecord;
  onClose: () => void;
}) {
  const { setToastMessage } = useApp();
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await api.submitReport({
        targetUserId: message.senderId,
        conversationId: message.conversationId,
        messageId: message.id,
        reason: reason.trim(),
      });
      setToastMessage('Report submitted to administrators.');
      onClose();
    } catch (err) {
      setToastMessage(err instanceof ApiError ? err.message : 'Failed to submit report.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalFrame title="Report message" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Reporting message from @{message.senderUsername}. Moderators will review the report.
        </p>
        <textarea
          rows={3}
          required
          minLength={4}
          placeholder="Describe why this violates workspace guidelines..."
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
        />
        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-xl bg-red-600 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
        >
          {submitting ? 'Submitting...' : 'Submit report'}
        </button>
      </form>
    </ModalFrame>
  );
}

export function MediaViewerModal({
  attachment,
  onClose,
}: {
  attachment: AttachmentInfo;
  onClose: () => void;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Media preview"
      className="fixed inset-0 z-50 flex flex-col bg-slate-950/90 p-4 backdrop-blur-sm"
    >
      <div className="flex items-center justify-between text-white">
        <span className="truncate text-sm font-semibold">{attachment.fileName}</span>
        <div className="flex items-center gap-2">
          <a
            href={attachment.url}
            download={attachment.fileName}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 px-3 py-2 text-xs font-semibold hover:bg-white/20"
          >
            <Download className="h-4 w-4" />
            Download
          </a>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close media viewer"
            className="rounded-xl bg-white/10 p-2 hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div className="flex flex-1 items-center justify-center overflow-hidden p-4">
        {attachment.mimeType.startsWith('image/') ? (
          <img
            src={attachment.url}
            alt={attachment.fileName}
            className="max-h-full max-w-full rounded-xl object-contain"
          />
        ) : attachment.mimeType.startsWith('video/') ? (
          <video src={attachment.url} controls autoPlay className="max-h-full max-w-full rounded-xl" />
        ) : (
          <iframe src={attachment.url} title={attachment.fileName} className="h-full w-full max-w-4xl rounded-xl bg-white" />
        )}
      </div>
    </div>
  );
}

export function CallOverlay() {
  const {
    activeCall,
    localStream,
    remoteStream,
    acceptCall,
    rejectCall,
    endCall,
    toggleMic,
    toggleCamera,
    switchCamera,
  } = useApp();

  const [elapsed, setElapsed] = useState(0);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!activeCall?.startedAt) {
      setElapsed(0);
      return;
    }
    const id = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - (activeCall.startedAt ?? Date.now())) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeCall?.startedAt]);

  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream]);

  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
  }, [remoteStream]);

  if (!activeCall) return null;

  const mins = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const secs = String(elapsed % 60).padStart(2, '0');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Active call interface"
      className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-slate-950 p-6 text-white"
    >
      <div className="w-full max-w-3xl flex items-center justify-between">
        <div>
          <p className="font-display text-lg font-bold">{activeCall.peerName}</p>
          <p className="text-xs text-slate-400 font-mono tabular-nums">
            {activeCall.status === 'ringing'
              ? activeCall.direction === 'incoming'
                ? `Incoming ${activeCall.callType} call`
                : 'Ringing...'
              : `${activeCall.callType.toUpperCase()} · ${mins}:${secs}`}
          </p>
        </div>
        {!activeCall.turnConfigured && (
          <span className="text-[11px] text-amber-300">
            STUN mode (configure TURN credentials for strict symmetric NATs)
          </span>
        )}
      </div>

      <div className="relative flex flex-1 w-full max-w-3xl items-center justify-center my-6 overflow-hidden rounded-2xl bg-slate-900 border border-slate-800">
        {activeCall.callType === 'video' && remoteStream ? (
          <video ref={remoteVideoRef} autoPlay playsInline className="h-full w-full object-cover" />
        ) : (
          <div className="flex flex-col items-center gap-4 text-center px-6">
            <Avatar name={activeCall.peerName} src={activeCall.peerAvatarUrl} size="xl" />
            <p className="text-sm text-slate-300">
              {activeCall.mediaError
                ? activeCall.mediaError
                : remoteStream
                ? 'Audio connected'
                : activeCall.status === 'ringing'
                ? 'Waiting for answer...'
                : 'Negotiating peer connection...'}
            </p>
          </div>
        )}

        {activeCall.callType === 'video' && localStream && (
          <video
            ref={localVideoRef}
            autoPlay
            muted
            playsInline
            className="absolute bottom-4 right-4 h-36 w-28 rounded-xl border border-slate-700 object-cover shadow-lg"
          />
        )}
      </div>

      <div className="flex items-center gap-3">
        {activeCall.direction === 'incoming' && activeCall.status === 'ringing' ? (
          <>
            <button
              type="button"
              onClick={() => void acceptCall()}
              className="flex h-12 items-center gap-2 rounded-xl bg-emerald-600 px-6 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              <PhoneIncoming className="h-4 w-4" />
              Accept
            </button>
            <button
              type="button"
              onClick={() => void rejectCall()}
              className="flex h-12 items-center gap-2 rounded-xl bg-red-600 px-6 text-sm font-semibold text-white hover:bg-red-700"
            >
              <PhoneOff className="h-4 w-4" />
              Decline
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={toggleMic}
              aria-label={activeCall.micMuted ? 'Unmute microphone' : 'Mute microphone'}
              className={`flex h-12 w-12 items-center justify-center rounded-xl ${
                activeCall.micMuted ? 'bg-red-600' : 'bg-slate-800 hover:bg-slate-700'
              }`}
            >
              {activeCall.micMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </button>
            {activeCall.callType === 'video' && (
              <>
                <button
                  type="button"
                  onClick={toggleCamera}
                  aria-label={activeCall.cameraEnabled ? 'Disable camera' : 'Enable camera'}
                  className={`flex h-12 w-12 items-center justify-center rounded-xl ${
                    !activeCall.cameraEnabled ? 'bg-red-600' : 'bg-slate-800 hover:bg-slate-700'
                  }`}
                >
                  {activeCall.cameraEnabled ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}
                </button>
                <button
                  type="button"
                  onClick={() => void switchCamera()}
                  aria-label="Switch camera"
                  className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-800 hover:bg-slate-700"
                >
                  <RefreshCw className="h-5 w-5" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => void endCall()}
              aria-label="End call"
              className="flex h-12 items-center gap-2 rounded-xl bg-red-600 px-6 text-sm font-semibold text-white hover:bg-red-700"
            >
              <PhoneOff className="h-4 w-4" />
              End call
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function ModalFrame({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-950">
        <div className="flex items-center justify-between pb-4">
          <h3 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
