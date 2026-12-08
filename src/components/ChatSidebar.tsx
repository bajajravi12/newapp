import { useMemo, useState } from 'react';
import {
  Archive,
  Bell,
  BellOff,
  Bookmark,
  MessageSquarePlus,
  Phone,
  Search,
  Settings,
  Shield,
  Users,
  Moon,
  Sun,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { Avatar } from './Avatar';

interface ChatSidebarProps {
  activeSection: 'chats' | 'calls' | 'saved' | 'archived' | 'notifications' | 'settings' | 'profile' | 'admin';
  onSelectSection: (s: ChatSidebarProps['activeSection']) => void;
  onOpenNewChat: () => void;
  onOpenNewGroup: () => void;
}

function formatListTime(ts: number | null): string {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function ChatSidebar({
  activeSection,
  onSelectSection,
  onOpenNewChat,
  onOpenNewGroup,
}: ChatSidebarProps) {
  const {
    user,
    settings,
    updateSettings,
    conversations,
    archivedConversations,
    activeConversationId,
    selectConversation,
    typingByConv,
    notifications,
    wsStatus,
  } = useApp();

  const [filterText, setFilterText] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'unread' | 'groups'>('all');

  const unreadNotifications = notifications.filter((n) => !n.isRead).length;

  const filteredConversations = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return conversations.filter((c) => {
      if (filterMode === 'unread' && c.unreadCount === 0) return false;
      if (filterMode === 'groups' && c.type !== 'group') return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        (c.otherUser?.username.toLowerCase().includes(q) ?? false) ||
        (c.lastMessagePreview?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [conversations, filterText, filterMode]);

  const toggleTheme = () => {
    void updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' });
  };

  return (
    <div className="flex h-full w-full md:w-[360px] lg:w-[390px] shrink-0 border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950">
      {/* Desktop navigation icon rail */}
      <nav
        aria-label="Primary workspace navigation"
        className="hidden md:flex w-16 flex-col items-center justify-between border-r border-slate-200 bg-slate-50 py-4 dark:border-slate-800 dark:bg-slate-900/60"
      >
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => onSelectSection('profile')}
            aria-label="My profile"
            title={user?.displayName ?? 'Profile'}
            className="mb-3 rounded-full p-0.5 ring-2 ring-transparent hover:ring-blue-600/30 transition-all"
          >
            <Avatar name={user?.displayName ?? 'User'} src={user?.avatarUrl} size="sm" isOnline />
          </button>

          <RailButton
            active={activeSection === 'chats'}
            label="Chats"
            onClick={() => onSelectSection('chats')}
            icon={<MessageSquarePlus className="h-5 w-5" />}
            badge={conversations.reduce((acc, c) => acc + c.unreadCount, 0)}
          />
          <RailButton
            active={activeSection === 'calls'}
            label="Calls"
            onClick={() => onSelectSection('calls')}
            icon={<Phone className="h-5 w-5" />}
          />
          <RailButton
            active={activeSection === 'saved'}
            label="Saved messages"
            onClick={() => onSelectSection('saved')}
            icon={<Bookmark className="h-5 w-5" />}
          />
          <RailButton
            active={activeSection === 'archived'}
            label="Archived chats"
            onClick={() => onSelectSection('archived')}
            icon={<Archive className="h-5 w-5" />}
            badge={archivedConversations.length > 0 ? archivedConversations.length : undefined}
          />
          <RailButton
            active={activeSection === 'notifications'}
            label="Notifications"
            onClick={() => onSelectSection('notifications')}
            icon={<Bell className="h-5 w-5" />}
            badge={unreadNotifications}
          />
        </div>

        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={settings.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            {settings.theme === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
          </button>
          <RailButton
            active={activeSection === 'admin'}
            label="Admin console"
            onClick={() => onSelectSection('admin')}
            icon={<Shield className="h-5 w-5" />}
          />
          <RailButton
            active={activeSection === 'settings'}
            label="Settings"
            onClick={() => onSelectSection('settings')}
            icon={<Settings className="h-5 w-5" />}
          />
        </div>
      </nav>

      {/* Conversation list column */}
      <div className="flex flex-1 flex-col min-w-0">
        <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3 border-b border-slate-100 dark:border-slate-800/80">
          <div className="min-w-0">
            <h1 className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
              AARVI LIVE
            </h1>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {wsStatus === 'connected' ? 'Realtime active' : wsStatus === 'reconnecting' ? 'Reconnecting...' : 'Offline'}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenNewChat}
              aria-label="New direct message"
              title="New direct message"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-900"
            >
              <MessageSquarePlus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onOpenNewGroup}
              aria-label="New group or join invite"
              title="New group or join invite"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-900"
            >
              <Users className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Search & filter controls */}
        <div className="px-4 py-3 space-y-2.5 border-b border-slate-100 dark:border-slate-800/80">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              aria-label="Search conversations"
              placeholder="Search chats or @username"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:focus:bg-slate-950"
            />
          </div>

          <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-900">
            {(['all', 'unread', 'groups'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setFilterMode(mode)}
                className={`rounded-md py-1 text-xs font-medium capitalize transition-colors ${
                  filterMode === mode
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        {/* Conversation rows */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-900 pb-20 md:pb-2">
          {filteredConversations.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">No conversations found</p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Start a direct message or create a group to begin chatting.
              </p>
              <button
                type="button"
                onClick={onOpenNewChat}
                className="mt-4 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                Find people
              </button>
            </div>
          ) : (
            filteredConversations.map((conv) => {
              const isSelected = activeSection === 'chats' && activeConversationId === conv.id;
              const typingNames = typingByConv[conv.id] ?? [];
              const previewText =
                typingNames.length > 0
                  ? `${typingNames[0]} is typing...`
                  : conv.lastMessagePreview || 'No messages yet';

              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => {
                    onSelectSection('chats');
                    void selectConversation(conv.id);
                  }}
                  className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors ${
                    isSelected
                      ? 'bg-blue-50/70 dark:bg-blue-950/30'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-900/50'
                  }`}
                >
                  <Avatar
                    name={conv.title}
                    src={conv.avatarUrl}
                    size="md"
                    kind={conv.type}
                    isOnline={conv.type === 'direct' ? Boolean(conv.otherUser?.isOnline) : false}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {conv.title}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500">
                        {formatListTime(conv.lastMessageAt)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <span
                        className={`truncate text-xs ${
                          typingNames.length > 0
                            ? 'font-medium text-blue-600 dark:text-blue-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {previewText}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {conv.mutedUntil && conv.mutedUntil > Date.now() && (
                          <BellOff className="h-3.5 w-3.5 text-slate-400" aria-label="Muted" />
                        )}
                        {conv.unreadCount > 0 && (
                          <span className="font-mono text-xs font-bold tabular-nums text-blue-600 dark:text-blue-400">
                            {conv.unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

function RailButton({
  active,
  label,
  icon,
  onClick,
  badge,
}: {
  active: boolean;
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  badge?: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`relative flex h-10 w-10 items-center justify-center rounded-xl transition-colors ${
        active
          ? 'bg-blue-600 text-white'
          : 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
      }`}
    >
      {icon}
      {badge !== undefined && badge > 0 && (
        <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-blue-600 px-1 font-mono text-[10px] font-bold tabular-nums text-white ring-2 ring-slate-50 dark:ring-slate-900">
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </button>
  );
}
