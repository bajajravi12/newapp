import React, { useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { Bell, Bookmark, MessageSquare, Phone, Settings, Shield, WifiOff } from 'lucide-react';
import { AppProvider, useApp } from './context/AppContext';
import { AuthPage } from './pages/AuthPages';
import { ChatSidebar } from './components/ChatSidebar';
import { ChatWindow } from './components/ChatWindow';
import { ConversationDetailsPanel } from './components/ConversationDetailsPanel';
import {
  CallOverlay,
  ForwardMessageModal,
  GroupCreateOrJoinModal,
  MediaViewerModal,
  NewDirectChatModal,
  ReportModal,
} from './components/Modals';
import {
  ArchivedChatsView,
  CallHistoryView,
  NotificationsView,
  ProfileView,
  SavedMessagesView,
  SettingsAndPrivacyView,
} from './pages/SecondaryViews';
import { AdminDashboard } from './pages/AdminDashboard';
import type { AttachmentInfo, MessageRecord } from '../shared/types';

type SectionKey = 'chats' | 'calls' | 'saved' | 'archived' | 'notifications' | 'settings' | 'profile' | 'admin';

function WorkspaceShell({ initialSection = 'chats' }: { initialSection?: SectionKey }) {
  const navigate = useNavigate();
  const params = useParams<{ conversationId?: string }>();
  const {
    user,
    activeConversationId,
    selectConversation,
    browserOnline,
    announcements,
    toastMessage,
    setToastMessage,
  } = useApp();

  const [section, setSection] = useState<SectionKey>(initialSection);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [mediaPreview, setMediaPreview] = useState<AttachmentInfo | null>(null);
  const [forwardTarget, setForwardTarget] = useState<MessageRecord | null>(null);
  const [reportTarget, setReportTarget] = useState<MessageRecord | null>(null);

  React.useEffect(() => {
    if (params.conversationId && params.conversationId !== activeConversationId) {
      void selectConversation(params.conversationId);
    }
  }, [params.conversationId]);

  const handleSelectSection = (next: SectionKey) => {
    setSection(next);
    setDetailsOpen(false);
    if (next === 'chats') navigate('/');
    else navigate(`/${next}`);
  };

  const handleOpenConversation = (convId: string) => {
    setSection('chats');
    void selectConversation(convId);
    navigate('/');
  };

  const showMobileList = section === 'chats' && !activeConversationId;

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-white dark:bg-slate-950">
      {/* Offline / announcement banners */}
      {!browserOnline && (
        <div role="status" className="flex items-center justify-center gap-2 bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white">
          <WifiOff className="h-3.5 w-3.5" />
          You are offline. Changes will sync once connection returns.
        </div>
      )}

      {announcements.length > 0 && (
        <div className="flex items-center justify-center gap-2 border-b border-blue-200 bg-blue-50 px-4 py-1.5 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200">
          <span className="font-semibold">{announcements[0].title}:</span>
          <span className="truncate">{announcements[0].body}</span>
        </div>
      )}

      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Sidebar (always visible on desktop, visible on mobile when no chat is open) */}
        <div className={`${showMobileList ? 'flex w-full md:w-auto' : 'hidden md:flex'} h-full`}>
          <ChatSidebar
            activeSection={section}
            onSelectSection={handleSelectSection}
            onOpenNewChat={() => setNewChatOpen(true)}
            onOpenNewGroup={() => setNewGroupOpen(true)}
          />
        </div>

        {/* Main workspace viewport */}
        <main className={`${showMobileList ? 'hidden md:flex' : 'flex'} flex-1 min-w-0 h-full overflow-hidden`}>
          {section === 'chats' && (
            <>
              <ChatWindow
                onBackMobile={() => void selectConversation(null)}
                onToggleDetails={() => setDetailsOpen((v) => !v)}
                onOpenMedia={setMediaPreview}
                onOpenForward={setForwardTarget}
                onOpenReport={setReportTarget}
              />
              {detailsOpen && activeConversationId && (
                <ConversationDetailsPanel onClose={() => setDetailsOpen(false)} />
              )}
            </>
          )}
          {section === 'calls' && <CallHistoryView />}
          {section === 'saved' && <SavedMessagesView onOpenConversation={handleOpenConversation} />}
          {section === 'archived' && <ArchivedChatsView onOpenConversation={handleOpenConversation} />}
          {section === 'notifications' && <NotificationsView onOpenConversation={handleOpenConversation} />}
          {section === 'settings' && <SettingsAndPrivacyView />}
          {section === 'profile' && <ProfileView />}
          {section === 'admin' && <AdminDashboard />}
        </main>
      </div>

      {/* Mobile bottom navigation bar (<= 15% mobile height cap) */}
      {(showMobileList || section !== 'chats') && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-30 grid grid-cols-5 h-14 pb-safe border-t border-slate-200 bg-white/95 backdrop-blur-md dark:border-slate-800 dark:bg-slate-950/95"
        >
          <MobileTab
            active={section === 'chats'}
            label="Chats"
            icon={<MessageSquare className="h-4 w-4" />}
            onClick={() => {
              void selectConversation(null);
              handleSelectSection('chats');
            }}
          />
          <MobileTab
            active={section === 'calls'}
            label="Calls"
            icon={<Phone className="h-4 w-4" />}
            onClick={() => handleSelectSection('calls')}
          />
          <MobileTab
            active={section === 'saved'}
            label="Saved"
            icon={<Bookmark className="h-4 w-4" />}
            onClick={() => handleSelectSection('saved')}
          />
          <MobileTab
            active={section === 'notifications'}
            label="Alerts"
            icon={<Bell className="h-4 w-4" />}
            onClick={() => handleSelectSection('notifications')}
          />
          <MobileTab
            active={section === 'settings' || section === 'admin' || section === 'profile'}
            label={user?.adminRole ? 'Admin' : 'Settings'}
            icon={user?.adminRole ? <Shield className="h-4 w-4" /> : <Settings className="h-4 w-4" />}
            onClick={() => handleSelectSection(section === 'settings' ? 'admin' : 'settings')}
          />
        </nav>
      )}

      {/* Toast notification */}
      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-16 right-4 z-50 flex items-center gap-3 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg dark:bg-slate-800"
        >
          <span>{toastMessage}</span>
          <button type="button" onClick={() => setToastMessage(null)} className="text-slate-400 hover:text-white">
            Dismiss
          </button>
        </div>
      )}

      {/* Modals & Call Overlay */}
      {newChatOpen && <NewDirectChatModal onClose={() => setNewChatOpen(false)} />}
      {newGroupOpen && <GroupCreateOrJoinModal onClose={() => setNewGroupOpen(false)} />}
      {mediaPreview && <MediaViewerModal attachment={mediaPreview} onClose={() => setMediaPreview(null)} />}
      {forwardTarget && <ForwardMessageModal message={forwardTarget} onClose={() => setForwardTarget(null)} />}
      {reportTarget && <ReportModal message={reportTarget} onClose={() => setReportTarget(null)} />}
      <CallOverlay />
    </div>
  );
}

function MobileTab({
  active,
  label,
  icon,
  onClick,
}: {
  active: boolean;
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
        active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function ProtectedRoute({ section = 'chats' }: { section?: SectionKey }) {
  const { loadingAuth, user } = useApp();
  if (loadingAuth) {
    return (
      <div className="flex h-dvh items-center justify-center bg-white dark:bg-slate-950">
        <p className="text-sm font-medium text-slate-500">Loading AARVI LIVE...</p>
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <WorkspaceShell initialSection={section} />;
}

function GuestRoute({ mode }: { mode: 'login' | 'register' | 'recover' }) {
  const { loadingAuth, user } = useApp();
  if (loadingAuth) {
    return (
      <div className="flex h-dvh items-center justify-center bg-white dark:bg-slate-950">
        <p className="text-sm font-medium text-slate-500">Loading AARVI LIVE...</p>
      </div>
    );
  }
  if (user) {
    return <Navigate to="/" replace />;
  }
  return <AuthPage initialMode={mode} />;
}

export default function App() {
  return (
    <AppProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<GuestRoute mode="login" />} />
          <Route path="/register" element={<GuestRoute mode="register" />} />
          <Route path="/recover" element={<GuestRoute mode="recover" />} />
          <Route path="/" element={<ProtectedRoute section="chats" />} />
          <Route path="/chats/:conversationId" element={<ProtectedRoute section="chats" />} />
          <Route path="/calls" element={<ProtectedRoute section="calls" />} />
          <Route path="/saved" element={<ProtectedRoute section="saved" />} />
          <Route path="/archived" element={<ProtectedRoute section="archived" />} />
          <Route path="/notifications" element={<ProtectedRoute section="notifications" />} />
          <Route path="/settings" element={<ProtectedRoute section="settings" />} />
          <Route path="/profile" element={<ProtectedRoute section="profile" />} />
          <Route path="/admin" element={<ProtectedRoute section="admin" />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AppProvider>
  );
}
