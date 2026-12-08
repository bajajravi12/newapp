import React, { useEffect, useState } from 'react';
import {
  ArchiveRestore,
  Bell,
  Bookmark,
  Check,
  KeyRound,
  LogOut,
  Monitor,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Shield,
  Trash2,
  UserCheck,
  Video,
} from 'lucide-react';
import { api, ApiError } from '../api/client';
import { useApp } from '../context/AppContext';
import { Avatar } from '../components/Avatar';
import type { CallRecord, MessageRecord, PublicUser, SessionInfo, VisibilitySetting } from '../../shared/types';

export function ProfileView() {
  const { user, updateLocalUser, setToastMessage } = useApp();
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [bio, setBio] = useState(user?.bio ?? '');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(user?.avatarUrl ?? null);
  const [saving, setSaving] = useState(false);

  const presetAvatars = [
    '/src/assets/images/avatar_priya_sharma_1796733274632.jpg',
    '/src/assets/images/avatar_arjun_mehta_1796733274959.jpg',
    '/src/assets/images/avatar_maya_lin_1796733275943.jpg',
  ];

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.updateProfile({ displayName, bio, avatarUrl });
      updateLocalUser(res.user);
      setToastMessage('Profile updated.');
    } catch (err) {
      setToastMessage(err instanceof ApiError ? err.message : 'Could not update profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SectionShell title="Profile" subtitle="Manage your public identity and avatar.">
      <form onSubmit={handleSave} className="max-w-xl space-y-6">
        <div className="flex items-center gap-5">
          <Avatar name={displayName || 'User'} src={avatarUrl} size="xl" isOnline />
          <div>
            <p className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">{user?.displayName}</p>
            <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
              @{user?.username} · Joined {user ? new Date(user.createdAt).toLocaleDateString() : ''}
            </p>
          </div>
        </div>

        <div>
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">Choose a studio portrait or clear</p>
          <div className="mt-2 flex items-center gap-3">
            {presetAvatars.map((src) => (
              <button
                key={src}
                type="button"
                onClick={() => setAvatarUrl(src)}
                className={`rounded-full p-0.5 ring-2 transition-all ${
                  avatarUrl === src ? 'ring-blue-600' : 'ring-transparent hover:ring-slate-300'
                }`}
              >
                <img src={src} alt="Preset portrait" className="h-12 w-12 rounded-full object-cover" />
              </button>
            ))}
            <button
              type="button"
              onClick={() => setAvatarUrl(null)}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-900"
            >
              Use initials
            </button>
          </div>
        </div>

        <div>
          <label htmlFor="prof-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Display name
          </label>
          <input
            id="prof-name"
            required
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-900"
          />
        </div>

        <div>
          <label htmlFor="prof-bio" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Bio
          </label>
          <textarea
            id="prof-bio"
            rows={3}
            maxLength={240}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="Role, status, or working hours..."
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-900"
          />
        </div>

        <button
          type="submit"
          disabled={saving}
          className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
        >
          {saving ? 'Saving...' : 'Save profile'}
        </button>
      </form>
    </SectionShell>
  );
}

export function SettingsAndPrivacyView() {
  const { settings, updateSettings, logout, logoutAll, setToastMessage } = useApp();
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [blocked, setBlocked] = useState<PublicUser[]>([]);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRecoveryKey, setNewRecoveryKey] = useState<string | null>(null);

  useEffect(() => {
    void api.listSessions().then((res) => setSessions(res.sessions)).catch(() => {});
    void api.listBlocked().then((res) => setBlocked(res.blocked)).catch(() => {});
  }, []);

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setToastMessage('Password updated successfully.');
    } catch (err) {
      setToastMessage(err instanceof ApiError ? err.message : 'Password update failed.');
    }
  };

  return (
    <SectionShell title="Settings & Privacy" subtitle="Appearance, privacy controls, security, and active devices.">
      <div className="max-w-2xl space-y-10">
        {/* Theme */}
        <section className="space-y-3">
          <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">Appearance</h3>
          <div className="grid grid-cols-3 gap-2 max-w-sm rounded-xl bg-slate-100 p-1 dark:bg-slate-900">
            {(['light', 'dark', 'system'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => void updateSettings({ theme: t })}
                className={`rounded-lg py-2 text-xs font-semibold capitalize ${
                  settings.theme === t
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </section>

        {/* Privacy */}
        <section className="space-y-4 border-t border-slate-200 pt-6 dark:border-slate-800">
          <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">Privacy controls</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Last seen &amp; online visibility
              </label>
              <select
                value={settings.lastSeenVisibility}
                onChange={(e) => void updateSettings({ lastSeenVisibility: e.target.value as VisibilitySetting })}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="everyone">Everyone</option>
                <option value="contacts">Contacts</option>
                <option value="nobody">Nobody</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Profile photo visibility
              </label>
              <select
                value={settings.profilePhotoVisibility}
                onChange={(e) => void updateSettings({ profilePhotoVisibility: e.target.value as VisibilitySetting })}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="everyone">Everyone</option>
                <option value="contacts">Contacts</option>
                <option value="nobody">Nobody</option>
              </select>
            </div>
          </div>

          <label className="flex items-center justify-between py-1 text-sm text-slate-700 dark:text-slate-300">
            <span>Send read receipts</span>
            <input
              type="checkbox"
              checked={settings.readReceiptsEnabled}
              onChange={(e) => void updateSettings({ readReceiptsEnabled: e.target.checked })}
            />
          </label>
          <label className="flex items-center justify-between py-1 text-sm text-slate-700 dark:text-slate-300">
            <span>Show typing indicators</span>
            <input
              type="checkbox"
              checked={settings.typingIndicatorsEnabled}
              onChange={(e) => void updateSettings({ typingIndicatorsEnabled: e.target.checked })}
            />
          </label>
        </section>

        {/* Blocked users */}
        <section className="space-y-3 border-t border-slate-200 pt-6 dark:border-slate-800">
          <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">Blocked users</h3>
          {blocked.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">You have not blocked any users.</p>
          ) : (
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {blocked.map((b) => (
                <div key={b.id} className="flex items-center justify-between px-4 py-3">
                  <div>
                    <p className="text-sm font-semibold">{b.displayName}</p>
                    <p className="text-xs text-slate-500">@{b.username}</p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.unblockUser(b.id);
                      setBlocked((prev) => prev.filter((x) => x.id !== b.id));
                      setToastMessage(`Unblocked @${b.username}.`);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-900"
                  >
                    <UserCheck className="h-3.5 w-3.5" />
                    Unblock
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Password & recovery */}
        <section className="space-y-4 border-t border-slate-200 pt-6 dark:border-slate-800">
          <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">Security &amp; recovery</h3>
          <form onSubmit={handlePasswordChange} className="grid gap-3 sm:grid-cols-2">
            <input
              type="password"
              required
              placeholder="Current password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
            <input
              type="password"
              required
              minLength={8}
              placeholder="New password (min 8 chars)"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
            <button
              type="submit"
              className="sm:col-span-2 w-fit rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              Change password
            </button>
          </form>

          <div className="pt-2">
            <button
              type="button"
              onClick={async () => {
                const res = await api.regenerateRecoveryKey();
                setNewRecoveryKey(res.recoveryKey);
              }}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-900"
            >
              <KeyRound className="h-4 w-4" />
              Regenerate recovery key
            </button>
            {newRecoveryKey && (
              <p className="mt-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 font-mono text-xs font-semibold text-blue-900 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-200">
                New recovery key: {newRecoveryKey}
              </p>
            )}
          </div>
        </section>

        {/* Active sessions */}
        <section className="space-y-3 border-t border-slate-200 pt-6 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">Active sessions</h3>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void logout()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-900"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
              <button
                type="button"
                onClick={() => void logoutAll()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
              >
                Sign out all devices
              </button>
            </div>
          </div>

          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {sessions.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="flex items-center gap-3 min-w-0">
                  <Monitor className="h-4 w-4 shrink-0 text-slate-400" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {s.deviceName} {s.isCurrent ? '(Current device)' : ''}
                    </p>
                    <p className="truncate text-xs text-slate-500 font-mono tabular-nums">
                      Active {new Date(s.lastActiveAt).toLocaleString()}
                    </p>
                  </div>
                </div>
                {!s.isCurrent && (
                  <button
                    type="button"
                    onClick={async () => {
                      await api.revokeSession(s.id);
                      setSessions((prev) => prev.filter((x) => x.id !== s.id));
                      setToastMessage('Device session revoked.');
                    }}
                    aria-label={`Revoke session ${s.deviceName}`}
                    className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
    </SectionShell>
  );
}

export function NotificationsView({ onOpenConversation }: { onOpenConversation: (id: string) => void }) {
  const { notifications, settings, updateSettings, markNotificationsRead, setToastMessage } = useApp();
  const [browserPerm, setBrowserPerm] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );

  const requestBrowserPermission = async () => {
    if (typeof Notification === 'undefined') {
      setToastMessage('Browser notifications are not supported on this device.');
      return;
    }
    const perm = await Notification.requestPermission();
    setBrowserPerm(perm);
    if (perm === 'granted') {
      await api.savePushSubscription({ endpoint: `browser://${window.location.origin}/${Date.now()}` }).catch(() => {});
      setToastMessage('Browser notifications enabled.');
    }
  };

  return (
    <SectionShell title="Notifications" subtitle="Manage alerts, browser permissions, and unread updates.">
      <div className="max-w-2xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Browser push alerts</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Status: {browserPerm === 'unsupported' ? 'Not supported in this browser' : browserPerm}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {browserPerm !== 'granted' && browserPerm !== 'unsupported' && (
              <button
                type="button"
                onClick={requestBrowserPermission}
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                Enable browser alerts
              </button>
            )}
            <button
              type="button"
              onClick={() => void markNotificationsRead()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-900"
            >
              <Check className="h-3.5 w-3.5" />
              Mark all read
            </button>
          </div>
        </div>

        <div className="space-y-2 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
          <label className="flex items-center justify-between text-sm">
            <span>Desktop notification banners</span>
            <input
              type="checkbox"
              checked={settings.desktopNotifications}
              onChange={(e) => void updateSettings({ desktopNotifications: e.target.checked })}
            />
          </label>
          <label className="flex items-center justify-between text-sm">
            <span>Notification sounds</span>
            <input
              type="checkbox"
              checked={settings.soundNotifications}
              onChange={(e) => void updateSettings({ soundNotifications: e.target.checked })}
            />
          </label>
        </div>

        <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
          {notifications.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-slate-500">
              <Bell className="mx-auto mb-2 h-6 w-6 text-slate-400" />
              No notifications yet.
            </div>
          ) : (
            notifications.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => {
                  void markNotificationsRead(n.id);
                  if (n.conversationId) onOpenConversation(n.conversationId);
                }}
                className={`flex w-full items-start justify-between gap-3 px-4 py-3.5 text-left hover:bg-slate-50 dark:hover:bg-slate-900 ${
                  !n.isRead ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                }`}
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{n.title}</p>
                  <p className="mt-0.5 truncate text-xs text-slate-600 dark:text-slate-400">{n.body}</p>
                </div>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-400">
                  {new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </SectionShell>
  );
}

export function CallHistoryView() {
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void api
      .listCalls()
      .then((res) => setCalls(res.calls))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  return (
    <SectionShell title="Call History" subtitle="Recent voice and video calls.">
      {loading ? (
        <p className="text-sm text-slate-500">Loading call history...</p>
      ) : calls.length === 0 ? (
        <div className="max-w-lg rounded-2xl border border-slate-200 p-10 text-center dark:border-slate-800">
          <Phone className="mx-auto h-7 w-7 text-slate-400" />
          <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">No calls recorded yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Start a voice or video call from any direct conversation header.
          </p>
        </div>
      ) : (
        <div className="max-w-2xl divide-y divide-slate-100 rounded-2xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
          {calls.map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-3 px-4 py-3.5">
              <div className="flex items-center gap-3 min-w-0">
                <Avatar name={c.peerName} src={c.peerAvatarUrl} size="sm" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">{c.peerName}</p>
                  <div className="flex items-center gap-1.5 text-xs text-slate-500">
                    {c.status === 'missed' || c.status === 'rejected' ? (
                      <PhoneMissed className="h-3.5 w-3.5 text-red-500" />
                    ) : c.direction === 'incoming' ? (
                      <PhoneIncoming className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <PhoneOutgoing className="h-3.5 w-3.5 text-blue-600" />
                    )}
                    <span className="capitalize">{c.callType}</span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{c.status}</span>
                    {c.durationSec > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{c.durationSec}s</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {c.callType === 'video' ? <Video className="h-4 w-4 text-slate-400" /> : <Phone className="h-4 w-4 text-slate-400" />}
                <span className="font-mono text-xs tabular-nums text-slate-400">
                  {new Date(c.startedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </SectionShell>
  );
}

export function SavedMessagesView({ onOpenConversation }: { onOpenConversation: (id: string) => void }) {
  const { conversations } = useApp();
  const [starred, setStarred] = useState<MessageRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const savedNotebook = conversations.find((c) => c.type === 'saved');

  useEffect(() => {
    void api
      .listStarred()
      .then((res) => setStarred(res.messages))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  return (
    <SectionShell title="Saved Messages" subtitle="Your personal notes workspace and starred messages.">
      <div className="max-w-2xl space-y-6">
        {savedNotebook && (
          <div className="flex items-center justify-between rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <Avatar name="Saved Messages" kind="saved" size="md" />
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Personal Notes Chat</p>
                <p className="text-xs text-slate-500">Send drafts, files, and links to yourself.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onOpenConversation(savedNotebook.id)}
              className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              Open notes
            </button>
          </div>
        )}

        <div>
          <h3 className="mb-3 font-display text-sm font-bold text-slate-900 dark:text-slate-100">Starred messages</h3>
          {loading ? (
            <p className="text-xs text-slate-500">Loading starred messages...</p>
          ) : starred.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 p-10 text-center dark:border-slate-800">
              <Bookmark className="mx-auto h-6 w-6 text-slate-400" />
              <p className="mt-2 text-sm text-slate-500">Star any message in a chat to save it here.</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {starred.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onOpenConversation(m.conversationId)}
                  className="block w-full px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-900"
                >
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{m.senderDisplayName}</span>
                    <span className="font-mono tabular-nums">{new Date(m.createdAt).toLocaleString()}</span>
                  </div>
                  <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">{m.content || m.attachment?.fileName}</p>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </SectionShell>
  );
}

export function ArchivedChatsView({ onOpenConversation }: { onOpenConversation: (id: string) => void }) {
  const { archivedConversations, refreshConversations, setToastMessage } = useApp();

  return (
    <SectionShell title="Archived Chats" subtitle="Conversations moved out of your active inbox.">
      {archivedConversations.length === 0 ? (
        <div className="max-w-lg rounded-2xl border border-slate-200 p-10 text-center dark:border-slate-800">
          <Shield className="mx-auto h-6 w-6 text-slate-400" />
          <p className="mt-2 text-sm text-slate-500">No archived conversations.</p>
        </div>
      ) : (
        <div className="max-w-2xl divide-y divide-slate-100 rounded-2xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
          {archivedConversations.map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <button
                type="button"
                onClick={() => onOpenConversation(c.id)}
                className="flex items-center gap-3 min-w-0 text-left"
              >
                <Avatar name={c.title} src={c.avatarUrl} kind={c.type} size="sm" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">{c.title}</p>
                  <p className="truncate text-xs text-slate-500">{c.lastMessagePreview || 'Archived conversation'}</p>
                </div>
              </button>
              <button
                type="button"
                onClick={async () => {
                  await api.updateConversationState(c.id, { isArchived: false });
                  await refreshConversations();
                  setToastMessage('Conversation unarchived.');
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-900"
              >
                <ArchiveRestore className="h-3.5 w-3.5" />
                Unarchive
              </button>
            </div>
          ))}
        </div>
      )}
    </SectionShell>
  );
}

export function SectionShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex-1 overflow-y-auto bg-white p-6 sm:p-8 pb-24 md:pb-8 dark:bg-slate-950">
      <div className="mb-6 border-b border-slate-200 pb-4 dark:border-slate-800">
        <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">{title}</h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>
      </div>
      {children}
    </div>
  );
}
