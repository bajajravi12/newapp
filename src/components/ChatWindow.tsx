import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Copy,
  Download,
  Edit3,
  FileText,
  Forward,
  Info,
  Mic,
  Paperclip,
  Phone,
  Pin,
  Reply,
  Search,
  Send,
  Smile,
  Square,
  Star,
  Trash2,
  Video,
  X,
  Flag,
} from 'lucide-react';
import { api, ApiError } from '../api/client';
import { useApp } from '../context/AppContext';
import { Avatar } from './Avatar';
import type { AttachmentInfo, MessageRecord } from '../../shared/types';

interface ChatWindowProps {
  onBackMobile: () => void;
  onToggleDetails: () => void;
  onOpenMedia: (att: AttachmentInfo) => void;
  onOpenForward: (msg: MessageRecord) => void;
  onOpenReport: (msg: MessageRecord) => void;
}

const QUICK_EMOJIS = ['👍', '❤️', '😂', '🎉', '🔥', '👀'];

function formatMsgTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ChatWindow({
  onBackMobile,
  onToggleDetails,
  onOpenMedia,
  onOpenForward,
  onOpenReport,
}: ChatWindowProps) {
  const {
    user,
    activeConversation,
    messagesByConv,
    hasMoreByConv,
    typingByConv,
    loadOlderMessages,
    sendMessage,
    sendTyping,
    editMessage,
    deleteMessage,
    toggleReaction,
    toggleStar,
    togglePin,
    startCall,
    setToastMessage,
  } = useApp();

  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<MessageRecord | null>(null);
  const [editingMsg, setEditingMsg] = useState<MessageRecord | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [emojiMenuMsgId, setEmojiMenuMsgId] = useState<string | null>(null);
  const [composerEmojiOpen, setComposerEmojiOpen] = useState(false);

  // Search within chat
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<MessageRecord[] | null>(null);

  // Multi-select mode
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Voice recording
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<BlobPart[]>([]);
  const recordTimerRef = useRef<number | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);

  const convId = activeConversation?.id ?? null;
  const messages = useMemo(() => (convId ? messagesByConv[convId] ?? [] : []), [convId, messagesByConv]);
  const hasMore = convId ? Boolean(hasMoreByConv[convId]) : false;
  const typingNames = convId ? typingByConv[convId] ?? [] : [];
  const pinnedMessages = useMemo(() => messages.filter((m) => m.isPinned && !m.deletedForEveryone), [messages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [convId, messages.length]);

  useEffect(() => {
    setSelectedIds(new Set());
    setSearchOpen(false);
    setSearchQuery('');
    setSearchResults(null);
    setReplyTo(null);
    setEditingMsg(null);
  }, [convId]);

  if (!activeConversation) {
    return (
      <div className="hidden md:flex flex-1 flex-col items-center justify-center bg-slate-50/70 px-8 text-center dark:bg-slate-950">
        <div className="max-w-sm">
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
            Select a conversation
          </h2>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            Choose a direct chat or group from the sidebar, or start a new conversation to message in real time.
          </p>
        </div>
      </div>
    );
  }

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!convId) return;
    sendTyping(convId, val.trim().length > 0);
    if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = window.setTimeout(() => {
      sendTyping(convId, false);
    }, 2000);
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!convId || sending) return;

    if (editingMsg) {
      const trimmed = draft.trim();
      if (!trimmed) return;
      setSending(true);
      try {
        await editMessage(editingMsg.id, trimmed);
        setEditingMsg(null);
        setDraft('');
      } catch (err) {
        setToastMessage(err instanceof ApiError ? err.message : 'Failed to edit message.');
      } finally {
        setSending(false);
      }
      return;
    }

    if (!draft.trim() && !pendingFile) return;
    setSending(true);
    try {
      sendTyping(convId, false);
      await sendMessage(
        convId,
        {
          content: draft.trim(),
          replyToId: replyTo?.id ?? null,
          attachmentFile: pendingFile,
        },
        (pct) => setUploadProgress(pct)
      );
      setDraft('');
      setReplyTo(null);
      setPendingFile(null);
      setUploadProgress(null);
    } catch (err) {
      setToastMessage(err instanceof ApiError ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  };

  const startVoiceRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setToastMessage('Voice recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size > 0 && convId) {
          const file = new File([blob], `voice-${Date.now()}.webm`, { type: blob.type });
          try {
            await sendMessage(convId, {
              type: 'voice',
              content: '',
              attachmentFile: file,
              durationMs: recordSeconds * 1000,
            });
          } catch (err) {
            setToastMessage(err instanceof ApiError ? err.message : 'Could not send voice message.');
          }
        }
        setRecordSeconds(0);
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setRecording(true);
      setRecordSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setToastMessage('Microphone permission denied or unavailable.');
    }
  };

  const stopVoiceRecording = () => {
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setRecording(false);
  };

  const runInChatSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!convId || searchQuery.trim().length < 2) {
      setSearchResults(null);
      return;
    }
    try {
      const res = await api.searchMessages(searchQuery.trim(), convId);
      setSearchResults(res.messages);
    } catch {
      setToastMessage('Search failed.');
    }
  };

  const toggleSelectMsg = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulkCopy = async () => {
    const selectedText = messages
      .filter((m) => selectedIds.has(m.id))
      .map((m) => `${m.senderDisplayName}: ${m.content}`)
      .join('\n');
    await navigator.clipboard.writeText(selectedText).catch(() => {});
    setToastMessage(`Copied ${selectedIds.size} message(s).`);
    setSelectedIds(new Set());
  };

  const handleBulkDelete = async () => {
    for (const id of selectedIds) {
      await deleteMessage(id, false);
    }
    setSelectedIds(new Set());
  };

  const subStatus =
    typingNames.length > 0
      ? `${typingNames.join(', ')} typing...`
      : activeConversation.type === 'direct'
      ? activeConversation.otherUser?.isOnline
        ? 'Online'
        : activeConversation.otherUser?.lastSeenAt
        ? `Last seen ${new Date(activeConversation.otherUser.lastSeenAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`
        : `@${activeConversation.otherUser?.username ?? 'user'}`
      : activeConversation.type === 'group'
      ? activeConversation.group?.description || 'Group conversation'
      : 'Personal notes & starred items';

  const displayedMessages = searchResults ?? messages;

  return (
    <div className="flex flex-1 flex-col min-w-0 h-full bg-white dark:bg-slate-950">
      {/* Chat header */}
      <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-3 py-3 sm:px-5 dark:border-slate-800">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackMobile}
            aria-label="Back to conversations"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 md:hidden dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <Avatar
            name={activeConversation.title}
            src={activeConversation.avatarUrl}
            size="md"
            kind={activeConversation.type}
            isOnline={activeConversation.type === 'direct' ? Boolean(activeConversation.otherUser?.isOnline) : false}
          />
          <div className="min-w-0">
            <h2 className="truncate font-display text-base font-bold text-slate-900 dark:text-slate-100">
              {activeConversation.title}
            </h2>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">{subStatus}</p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {activeConversation.type === 'direct' && activeConversation.otherUser && (
            <>
              <button
                type="button"
                onClick={() => void startCall(activeConversation.id, activeConversation.otherUser!, 'voice')}
                aria-label="Start voice call"
                title="Voice call"
                className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Phone className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => void startCall(activeConversation.id, activeConversation.otherUser!, 'video')}
                aria-label="Start video call"
                title="Video call"
                className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Video className="h-4 w-4" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v);
              setSearchResults(null);
            }}
            aria-label="Search messages in chat"
            title="Search messages"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Search className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onToggleDetails}
            aria-label="Conversation details"
            title="Conversation details"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Info className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* In-chat search bar */}
      {searchOpen && (
        <form
          onSubmit={runInChatSearch}
          className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900"
        >
          <Search className="h-4 w-4 text-slate-400" />
          <input
            type="search"
            placeholder="Search messages in this conversation..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
          />
          <button
            type="submit"
            className="rounded-lg bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-700"
          >
            Search
          </button>
          {searchResults && (
            <button
              type="button"
              onClick={() => {
                setSearchResults(null);
                setSearchQuery('');
              }}
              className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400"
            >
              Clear
            </button>
          )}
        </form>
      )}

      {/* Group announcement & pinned message banners */}
      {activeConversation.group?.announcement && (
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-blue-50/60 px-4 py-2 text-xs text-slate-700 dark:border-slate-800 dark:bg-blue-950/30 dark:text-slate-200">
          <p className="truncate">
            <span className="font-semibold text-blue-700 dark:text-blue-400">Announcement: </span>
            {activeConversation.group.announcement}
          </p>
        </div>
      )}

      {pinnedMessages.length > 0 && (
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
          <div className="flex items-center gap-2 min-w-0">
            <Pin className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
            <span className="truncate">
              <strong className="font-semibold">Pinned:</strong> {pinnedMessages[pinnedMessages.length - 1].content}
            </span>
          </div>
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-400">
            {pinnedMessages.length}
          </span>
        </div>
      )}

      {/* Multi-select toolbar */}
      {selectedIds.size > 0 && (
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-4 py-2 text-xs text-white dark:border-slate-800">
          <span className="font-semibold tabular-nums">{selectedIds.size} selected</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleBulkCopy}
              className="rounded-lg bg-slate-800 px-3 py-1.5 font-medium hover:bg-slate-700"
            >
              Copy
            </button>
            <button
              type="button"
              onClick={handleBulkDelete}
              className="rounded-lg bg-red-600 px-3 py-1.5 font-medium hover:bg-red-700"
            >
              Delete for me
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="rounded-lg px-2 py-1.5 text-slate-300 hover:text-white"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Message stream */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3 bg-slate-50/50 dark:bg-slate-950">
        {hasMore && !searchResults && (
          <div className="flex justify-center pb-2">
            <button
              type="button"
              onClick={() => void loadOlderMessages(activeConversation.id)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
            >
              Load older messages
            </button>
          </div>
        )}

        {displayedMessages.length === 0 ? (
          <div className="py-16 text-center text-sm text-slate-500 dark:text-slate-400">
            {searchResults ? 'No matching messages found.' : 'No messages yet. Say hello below.'}
          </div>
        ) : (
          displayedMessages.map((msg) => {
            if (msg.type === 'system') {
              return (
                <div key={msg.id} className="flex justify-center py-1">
                  <span className="text-xs text-slate-500 dark:text-slate-400">{msg.content}</span>
                </div>
              );
            }

            const isMine = msg.senderId === user?.id;
            const isSelected = selectedIds.has(msg.id);

            return (
              <div
                key={msg.id}
                className={`group flex items-end gap-2 ${isMine ? 'justify-end' : 'justify-start'} ${
                  isSelected ? 'rounded-xl bg-blue-50/60 p-1 dark:bg-blue-950/30' : ''
                }`}
              >
                {!isMine && activeConversation.type === 'group' && (
                  <Avatar name={msg.senderDisplayName} src={msg.senderAvatarUrl} size="xs" />
                )}

                <div className={`relative max-w-[82%] sm:max-w-[68%] flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                  {/* Quick hover actions bar */}
                  {!msg.deletedForEveryone && !msg.id.startsWith('pending_') && (
                    <div
                      className={`mb-1 hidden group-hover:flex items-center gap-0.5 rounded-xl border border-slate-200 bg-white p-1 shadow-sm dark:border-slate-700 dark:bg-slate-900`}
                    >
                      <button
                        type="button"
                        onClick={() => setEmojiMenuMsgId(emojiMenuMsgId === msg.id ? null : msg.id)}
                        aria-label="React to message"
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800"
                      >
                        <Smile className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setReplyTo(msg)}
                        aria-label="Reply to message"
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800"
                      >
                        <Reply className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenForward(msg)}
                        aria-label="Forward message"
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800"
                      >
                        <Forward className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleStar(msg.id)}
                        aria-label={msg.isStarred ? 'Unstar message' : 'Star message'}
                        className={`rounded-lg p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 ${
                          msg.isStarred ? 'text-amber-500' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <Star className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void togglePin(msg.id)}
                        aria-label={msg.isPinned ? 'Unpin message' : 'Pin message'}
                        className={`rounded-lg p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 ${
                          msg.isPinned ? 'text-blue-600' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <Pin className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(msg.content).catch(() => {});
                          setToastMessage('Message copied.');
                        }}
                        aria-label="Copy message"
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      {isMine && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMsg(msg);
                            setDraft(msg.content);
                          }}
                          aria-label="Edit message"
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleSelectMsg(msg.id)}
                        aria-label="Select message"
                        className="rounded-lg px-1.5 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                      >
                        Select
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteMessage(msg.id, isMine)}
                        aria-label={isMine ? 'Delete for everyone' : 'Delete for me'}
                        title={isMine ? 'Delete for everyone' : 'Delete for me'}
                        className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                      {!isMine && (
                        <button
                          type="button"
                          onClick={() => onOpenReport(msg)}
                          aria-label="Report message"
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                        >
                          <Flag className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )}

                  {/* Quick emoji bar */}
                  {emojiMenuMsgId === msg.id && (
                    <div className="mb-1 flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2 py-1 shadow-sm dark:border-slate-700 dark:bg-slate-900">
                      {QUICK_EMOJIS.map((em) => (
                        <button
                          key={em}
                          type="button"
                          onClick={() => {
                            void toggleReaction(msg.id, em);
                            setEmojiMenuMsgId(null);
                          }}
                          className="rounded-lg p-1 text-base hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          {em}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Message bubble */}
                  <div
                    className={`rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                      isMine
                        ? 'bg-blue-600 text-white rounded-br-md'
                        : 'border border-slate-200 bg-white text-slate-900 rounded-bl-md dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {!isMine && activeConversation.type === 'group' && (
                      <p className="mb-1 text-xs font-semibold text-blue-600 dark:text-blue-400">
                        {msg.senderDisplayName}
                      </p>
                    )}

                    {msg.forwardedFromId && (
                      <p className={`mb-1 text-[11px] italic ${isMine ? 'text-blue-100' : 'text-slate-400'}`}>
                        Forwarded message
                      </p>
                    )}

                    {msg.replyTo && (
                      <div
                        className={`mb-2 rounded-xl px-3 py-1.5 text-xs ${
                          isMine
                            ? 'bg-blue-700/60 text-blue-50'
                            : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        <p className="font-semibold">{msg.replyTo.senderName}</p>
                        <p className="truncate">{msg.replyTo.content || 'Attachment'}</p>
                      </div>
                    )}

                    {/* Attachment rendering */}
                    {msg.attachment && !msg.deletedForEveryone && (
                      <div className="mb-2">
                        {msg.attachment.mimeType.startsWith('image/') ? (
                          <button
                            type="button"
                            onClick={() => onOpenMedia(msg.attachment!)}
                            className="block overflow-hidden rounded-xl"
                          >
                            <img
                              src={msg.attachment.url}
                              alt={msg.attachment.fileName}
                              className="max-h-64 w-auto rounded-xl object-cover"
                            />
                          </button>
                        ) : msg.attachment.mimeType.startsWith('video/') ? (
                          <video
                            src={msg.attachment.url}
                            controls
                            className="max-h-64 w-full rounded-xl bg-black"
                          />
                        ) : msg.attachment.mimeType.startsWith('audio/') ? (
                          <audio src={msg.attachment.url} controls className="w-60 max-w-full" />
                        ) : (
                          <div
                            className={`flex items-center gap-3 rounded-xl px-3 py-2 ${
                              isMine ? 'bg-blue-700/50' : 'bg-slate-100 dark:bg-slate-800'
                            }`}
                          >
                            <FileText className="h-5 w-5 shrink-0" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-semibold">{msg.attachment.fileName}</p>
                              <p className="text-[11px] opacity-80">{formatBytes(msg.attachment.sizeBytes)}</p>
                            </div>
                            <a
                              href={msg.attachment.url}
                              download={msg.attachment.fileName}
                              aria-label={`Download ${msg.attachment.fileName}`}
                              className="rounded-lg p-1.5 hover:bg-black/10"
                            >
                              <Download className="h-4 w-4" />
                            </a>
                          </div>
                        )}
                      </div>
                    )}

                    {msg.content && (
                      <p className={msg.deletedForEveryone ? 'italic opacity-75' : 'whitespace-pre-wrap break-words'}>
                        {msg.content}
                      </p>
                    )}

                    <div
                      className={`mt-1 flex items-center justify-end gap-1.5 text-[11px] font-mono tabular-nums ${
                        isMine ? 'text-blue-100' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {msg.isStarred && <Star className="h-3 w-3 fill-current" />}
                      {msg.isEdited && !msg.deletedForEveryone && <span>edited</span>}
                      <span>{formatMsgTime(msg.createdAt)}</span>
                      {isMine && !msg.id.startsWith('pending_') && (
                        msg.receiptStatus === 'read' ? (
                          <CheckCheck className="h-3.5 w-3.5" aria-label="Read" />
                        ) : msg.receiptStatus === 'delivered' ? (
                          <CheckCheck className="h-3.5 w-3.5 opacity-70" aria-label="Delivered" />
                        ) : (
                          <Check className="h-3.5 w-3.5 opacity-70" aria-label="Sent" />
                        )
                      )}
                    </div>
                  </div>

                  {/* Reactions row */}
                  {msg.reactions.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {msg.reactions.map((rxn) => (
                        <button
                          key={rxn.emoji}
                          type="button"
                          onClick={() => void toggleReaction(msg.id, rxn.emoji)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-xs font-medium tabular-nums transition-colors ${
                            rxn.reactedByMe
                              ? 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                              : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                          }`}
                        >
                          <span>{rxn.emoji}</span>
                          <span>{rxn.count}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <footer className="border-t border-slate-200 bg-white px-3 py-3 sm:px-5 pb-safe dark:border-slate-800 dark:bg-slate-950">
        {(replyTo || editingMsg || pendingFile) && (
          <div className="mb-2 flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="min-w-0">
              <p className="font-semibold text-blue-600 dark:text-blue-400">
                {editingMsg
                  ? 'Editing message'
                  : replyTo
                  ? `Replying to ${replyTo.senderDisplayName}`
                  : `Attachment: ${pendingFile?.name}`}
              </p>
              <p className="truncate text-slate-600 dark:text-slate-400">
                {editingMsg ? editingMsg.content : replyTo ? replyTo.content : pendingFile ? formatBytes(pendingFile.size) : ''}
              </p>
              {uploadProgress !== null && (
                <div className="mt-1.5 h-1.5 w-48 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                  <div className="h-full bg-blue-600 transition-all" style={{ width: `${uploadProgress}%` }} />
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setReplyTo(null);
                setEditingMsg(null);
                setPendingFile(null);
                setUploadProgress(null);
                if (editingMsg) setDraft('');
              }}
              aria-label="Cancel action"
              className="rounded-lg p-1 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {composerEmojiOpen && (
          <div className="mb-2 flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-900">
            {['😀', '🙌', '👍', '❤️', '🔥', '🎉', '👏', '✅', '🚀', '💡', '👀', '🙏'].map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => setDraft((d) => d + em)}
                className="rounded-lg px-2 py-1 text-lg hover:bg-white dark:hover:bg-slate-800"
              >
                {em}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex items-end gap-2">
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) setPendingFile(f);
              e.target.value = '';
            }}
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label="Attach file"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-900 dark:hover:text-slate-100"
          >
            <Paperclip className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={() => setComposerEmojiOpen((v) => !v)}
            aria-label="Insert emoji"
            className="hidden sm:flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-900 dark:hover:text-slate-100"
          >
            <Smile className="h-5 w-5" />
          </button>

          {recording ? (
            <div className="flex flex-1 items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
              <span className="font-mono font-semibold tabular-nums">
                Recording voice note · {recordSeconds}s
              </span>
              <button
                type="button"
                onClick={stopVoiceRecording}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1 text-xs font-semibold text-white hover:bg-red-700"
              >
                <Square className="h-3 w-3 fill-current" />
                Stop &amp; Send
              </button>
            </div>
          ) : (
            <textarea
              rows={1}
              aria-label="Message input"
              placeholder={editingMsg ? 'Update your message...' : 'Write a message...'}
              value={draft}
              onChange={(e) => handleDraftChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              className="max-h-32 flex-1 resize-none rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:focus:bg-slate-950"
            />
          )}

          {!recording && !draft.trim() && !pendingFile ? (
            <button
              type="button"
              onClick={startVoiceRecording}
              aria-label="Record voice message"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-900"
            >
              <Mic className="h-5 w-5" />
            </button>
          ) : !recording ? (
            <button
              type="submit"
              disabled={sending}
              aria-label="Send message"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
            </button>
          ) : null}
        </form>
      </footer>
    </div>
  );
}
