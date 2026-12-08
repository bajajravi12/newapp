import { useEffect, useState } from 'react';
import {
  Archive,
  Ban,
  Bell,
  BellOff,
  Check,
  Copy,
  Flag,
  LogOut,
  RefreshCw,
  Shield,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { api, ApiError } from '../api/client';
import { useApp } from '../context/AppContext';
import { Avatar } from './Avatar';
import type { GroupMemberInfo, PublicUser } from '../../shared/types';

export function ConversationDetailsPanel({ onClose }: { onClose: () => void }) {
  const {
    user,
    activeConversation,
    refreshConversations,
    selectConversation,
    setToastMessage,
  } = useApp();

  const [members, setMembers] = useState<GroupMemberInfo[]>([]);
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [groupAnnouncement, setGroupAnnouncement] = useState('');
  const [onlyAdminsPost, setOnlyAdminsPost] = useState(false);
  const [requireApproval, setRequireApproval] = useState(false);
  const [addQuery, setAddQuery] = useState('');
  const [userSuggestions, setUserSuggestions] = useState<PublicUser[]>([]);
  const [savingGroup, setSavingGroup] = useState(false);

  const grp = activeConversation?.group ?? null;
  const isGroupAdmin = grp?.myRole === 'owner' || grp?.myRole === 'admin';

  useEffect(() => {
    if (!grp) return;
    setGroupName(grp.name);
    setGroupDesc(grp.description);
    setGroupAnnouncement(grp.announcement ?? '');
    setOnlyAdminsPost(grp.onlyAdminsPost);
    setRequireApproval(grp.requireApproval);
    void api.listGroupMembers(grp.id).then((res) => setMembers(res.members)).catch(() => {});
  }, [grp?.id]);

  if (!activeConversation) return null;

  const isMuted = Boolean(activeConversation.mutedUntil && activeConversation.mutedUntil > Date.now());

  const handleToggleMute = async () => {
    await api.updateConversationState(activeConversation.id, {
      mutedUntil: isMuted ? null : Date.now() + 30 * 86_400_000,
    });
    await refreshConversations();
    setToastMessage(isMuted ? 'Notifications unmuted.' : 'Conversation muted.');
  };

  const handleArchive = async () => {
    await api.updateConversationState(activeConversation.id, {
      isArchived: !activeConversation.isArchived,
    });
    await refreshConversations();
    await selectConversation(null);
    onClose();
    setToastMessage(activeConversation.isArchived ? 'Chat unarchived.' : 'Chat archived.');
  };

  const handleClearChat = async () => {
    await api.updateConversationState(activeConversation.id, { clearChat: true });
    await selectConversation(activeConversation.id);
    setToastMessage('Chat history cleared for your account.');
  };

  const handleDeleteForMe = async () => {
    await api.updateConversationState(activeConversation.id, { deleteForMe: true });
    await refreshConversations();
    await selectConversation(null);
    onClose();
    setToastMessage('Conversation removed from your list.');
  };

  const handleBlockPeer = async () => {
    if (!activeConversation.otherUser) return;
    await api.blockUser(activeConversation.otherUser.id);
    setToastMessage(`Blocked @${activeConversation.otherUser.username}.`);
  };

  const handleSaveGroup = async () => {
    if (!grp) return;
    setSavingGroup(true);
    try {
      await api.updateGroup(grp.id, {
        name: groupName,
        description: groupDesc,
        announcement: groupAnnouncement || null,
        onlyAdminsPost,
        requireApproval,
      });
      await refreshConversations();
      setToastMessage('Group settings updated.');
    } catch (err) {
      setToastMessage(err instanceof ApiError ? err.message : 'Failed to update group.');
    } finally {
      setSavingGroup(false);
    }
  };

  const handleSearchAddMembers = async (q: string) => {
    setAddQuery(q);
    if (q.trim().length < 2) {
      setUserSuggestions([]);
      return;
    }
    const res = await api.searchUsers(q.trim());
    const memberSet = new Set(members.map((m) => m.userId));
    setUserSuggestions(res.users.filter((u) => !memberSet.has(u.id)));
  };

  return (
    <aside
      aria-label="Conversation details"
      className="fixed inset-y-0 right-0 z-30 flex w-full max-w-sm flex-col border-l border-slate-200 bg-white shadow-xl lg:static lg:w-80 lg:shadow-none dark:border-slate-800 dark:bg-slate-950"
    >
      <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
        <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
          {activeConversation.type === 'group' ? 'Group details' : 'Contact details'}
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details panel"
          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-6">
        <div className="flex flex-col items-center text-center">
          <Avatar
            name={activeConversation.title}
            src={activeConversation.avatarUrl}
            size="xl"
            kind={activeConversation.type}
            isOnline={Boolean(activeConversation.otherUser?.isOnline)}
          />
          <h4 className="mt-3 font-display text-lg font-bold text-slate-900 dark:text-slate-100">
            {activeConversation.title}
          </h4>
          {activeConversation.otherUser && (
            <>
              <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                @{activeConversation.otherUser.username}
              </p>
              {activeConversation.otherUser.bio && (
                <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {activeConversation.otherUser.bio}
                </p>
              )}
            </>
          )}
          {grp && (
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {members.filter((m) => m.status === 'active').length} active members
            </p>
          )}
        </div>

        {/* Conversation controls */}
        <div className="space-y-1.5 border-t border-slate-100 pt-4 dark:border-slate-800">
          <button
            type="button"
            onClick={handleToggleMute}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-900"
          >
            {isMuted ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
            {isMuted ? 'Unmute notifications' : 'Mute notifications'}
          </button>
          <button
            type="button"
            onClick={handleArchive}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-900"
          >
            <Archive className="h-4 w-4" />
            {activeConversation.isArchived ? 'Unarchive chat' : 'Archive chat'}
          </button>
          <button
            type="button"
            onClick={handleClearChat}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-900"
          >
            <RefreshCw className="h-4 w-4" />
            Clear chat for me
          </button>
          <button
            type="button"
            onClick={handleDeleteForMe}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
          >
            <Trash2 className="h-4 w-4" />
            Delete conversation
          </button>

          {activeConversation.otherUser && (
            <>
              <button
                type="button"
                onClick={handleBlockPeer}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
              >
                <Ban className="h-4 w-4" />
                Block @{activeConversation.otherUser.username}
              </button>
              <button
                type="button"
                onClick={async () => {
                  await api.submitReport({
                    targetUserId: activeConversation.otherUser!.id,
                    conversationId: activeConversation.id,
                    reason: 'Reported from conversation profile',
                  });
                  setToastMessage('Report submitted for moderation review.');
                }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-900"
              >
                <Flag className="h-4 w-4" />
                Report user
              </button>
            </>
          )}
        </div>

        {/* Group management & members */}
        {grp && (
          <div className="space-y-4 border-t border-slate-100 pt-4 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Invite code</span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(grp.inviteCode).catch(() => {});
                  setToastMessage(`Copied invite code: ${grp.inviteCode}`);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1 font-mono text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-900"
              >
                {grp.inviteCode}
                <Copy className="h-3 w-3" />
              </button>
            </div>

            {isGroupAdmin && (
              <div className="space-y-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">Admin controls</p>
                <input
                  type="text"
                  aria-label="Group name"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="Group name"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
                <textarea
                  rows={2}
                  aria-label="Group description"
                  value={groupDesc}
                  onChange={(e) => setGroupDesc(e.target.value)}
                  placeholder="Description"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
                <input
                  type="text"
                  aria-label="Group announcement"
                  value={groupAnnouncement}
                  onChange={(e) => setGroupAnnouncement(e.target.value)}
                  placeholder="Group announcement banner"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
                <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300">
                  <span>Only admins can post</span>
                  <input
                    type="checkbox"
                    checked={onlyAdminsPost}
                    onChange={(e) => setOnlyAdminsPost(e.target.checked)}
                  />
                </label>
                <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300">
                  <span>Require join approval</span>
                  <input
                    type="checkbox"
                    checked={requireApproval}
                    onChange={(e) => setRequireApproval(e.target.checked)}
                  />
                </label>
                <button
                  type="button"
                  disabled={savingGroup}
                  onClick={handleSaveGroup}
                  className="w-full rounded-lg bg-blue-600 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {savingGroup ? 'Saving...' : 'Save group settings'}
                </button>
              </div>
            )}

            {isGroupAdmin && (
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Add member
                </label>
                <input
                  type="search"
                  value={addQuery}
                  onChange={(e) => void handleSearchAddMembers(e.target.value)}
                  placeholder="Search @username to add..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
                {userSuggestions.map((u) => (
                  <div key={u.id} className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs dark:bg-slate-900">
                    <span className="truncate font-medium">{u.displayName} (@{u.username})</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.addGroupMember(grp.id, u.id);
                        const res = await api.listGroupMembers(grp.id);
                        setMembers(res.members);
                        setAddQuery('');
                        setUserSuggestions([]);
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white"
                    >
                      <UserPlus className="h-3 w-3" />
                      Add
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Members list */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">Members</p>
              {members.map((m) => (
                <div key={m.userId} className="flex items-center justify-between gap-2 py-1.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar name={m.displayName} src={m.avatarUrl} size="xs" isOnline={m.isOnline} />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {m.displayName}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        @{m.username} · {m.status === 'pending' ? 'Pending approval' : m.role}
                      </p>
                    </div>
                  </div>
                  {isGroupAdmin && m.userId !== user?.id && m.role !== 'owner' && (
                    <div className="flex items-center gap-1 shrink-0">
                      {m.status === 'pending' ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.updateGroupMember(grp.id, m.userId, { approvePending: true });
                            const res = await api.listGroupMembers(grp.id);
                            setMembers(res.members);
                          }}
                          aria-label={`Approve ${m.displayName}`}
                          className="rounded-lg bg-emerald-600 p-1.5 text-white"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.updateGroupMember(grp.id, m.userId, {
                              role: m.role === 'admin' ? 'member' : 'admin',
                            });
                            const res = await api.listGroupMembers(grp.id);
                            setMembers(res.members);
                          }}
                          title={m.role === 'admin' ? 'Demote to member' : 'Promote to admin'}
                          aria-label={`Toggle admin for ${m.displayName}`}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Shield className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await api.updateGroupMember(grp.id, m.userId, { remove: true });
                          const res = await api.listGroupMembers(grp.id);
                          setMembers(res.members);
                        }}
                        aria-label={`Remove ${m.displayName}`}
                        className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={async () => {
                await api.leaveGroup(grp.id);
                await refreshConversations();
                await selectConversation(null);
                onClose();
                setToastMessage('You left the group.');
              }}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-red-200 py-2.5 text-xs font-semibold text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:text-red-400 dark:hover:bg-red-950/30"
            >
              <LogOut className="h-4 w-4" />
              Leave group
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
