import React, { useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Megaphone, Search, ShieldAlert, UserCheck, UserX } from 'lucide-react';
import { api, ApiError } from '../api/client';
import { useApp } from '../context/AppContext';
import { SectionShell } from './SecondaryViews';
import type {
  AdminDashboardStats,
  AuditLogRecord,
  PublicUser,
  ReportRecord,
  SystemAnnouncement,
} from '../../shared/types';

export function AdminDashboard() {
  const { user, refreshSession, setToastMessage } = useApp();
  const [claimStatus, setClaimStatus] = useState<{ hasAdmin: boolean; requiresClaimCode: boolean } | null>(null);
  const [claimCode, setClaimCode] = useState('');
  const [claiming, setClaiming] = useState(false);

  const [loading, setLoading] = useState(false);
  const [stats, setStats] = useState<AdminDashboardStats | null>(null);
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [announcements, setAnnouncements] = useState<SystemAnnouncement[]>([]);
  const [workerErrors, setWorkerErrors] = useState<Array<{ requestId: string; route: string; method: string; status: number; message: string }>>([]);
  const [health, setHealth] = useState<Record<string, unknown> | null>(null);

  const [userSearch, setUserSearch] = useState('');
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');

  const isAdmin = Boolean(user?.adminRole);

  const loadAdminData = async () => {
    setLoading(true);
    try {
      const [overview, healthRes] = await Promise.all([api.adminOverview(), api.health(true)]);
      setStats(overview.stats);
      setUsers(overview.users);
      setReports(overview.reports);
      setAuditLogs(overview.auditLogs);
      setAnnouncements(overview.announcements);
      setWorkerErrors(overview.workerErrors);
      setHealth(healthRes);
    } catch {
      setToastMessage('Failed to load admin overview.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isAdmin) {
      void loadAdminData();
    } else {
      void api.adminClaimStatus().then(setClaimStatus).catch(() => {});
    }
  }, [isAdmin]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) => u.username.toLowerCase().includes(q) || u.displayName.toLowerCase().includes(q)
    );
  }, [users, userSearch]);

  if (!isAdmin) {
    return (
      <SectionShell title="Admin Console" subtitle="Secure administrative access and workspace governance.">
        <div className="max-w-md rounded-2xl border border-slate-200 p-6 dark:border-slate-800">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
            <ShieldAlert className="h-5 w-5" />
          </div>

          {claimStatus?.hasAdmin ? (
            <>
              <h3 className="mt-4 font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                Administrator access required
              </h3>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                This workspace already has an assigned administrator. Only authorized admin accounts can view moderation tools and audit logs.
              </p>
            </>
          ) : (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setClaiming(true);
                try {
                  await api.claimAdmin(claimCode);
                  await refreshSession();
                  setToastMessage('Administrator role claimed.');
                } catch (err) {
                  setToastMessage(err instanceof ApiError ? err.message : 'Unable to claim admin role.');
                } finally {
                  setClaiming(false);
                }
              }}
              className="mt-4 space-y-4"
            >
              <h3 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                Claim initial workspace administrator
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                No administrator has been configured yet. Claim initial super-admin access for @{user?.username}; this bootstrap action locks permanently once claimed.
              </p>
              {claimStatus?.requiresClaimCode && (
                <div>
                  <label htmlFor="admin-claim-code" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Server admin claim passcode
                  </label>
                  <input
                    id="admin-claim-code"
                    type="password"
                    required
                    value={claimCode}
                    onChange={(e) => setClaimCode(e.target.value)}
                    placeholder="Enter ADMIN_CLAIM_CODE"
                    className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
              )}
              <button
                type="submit"
                disabled={claiming}
                className="w-full rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                {claiming ? 'Claiming...' : 'Claim administrator role'}
              </button>
            </form>
          )}
        </div>
      </SectionShell>
    );
  }

  return (
    <SectionShell title="Admin Console" subtitle="Platform metrics, user moderation, reports, announcements, and audit logs.">
      {loading && !stats ? (
        <p className="text-sm text-slate-500">Loading workspace metrics...</p>
      ) : (
        <div className="space-y-8">
          {/* KPI grid */}
          {stats && (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
              <StatCell label="Total users" value={stats.totalUsers} />
              <StatCell label="Active users" value={stats.activeUsers} />
              <StatCell label="Online now" value={stats.onlineUsers} />
              <StatCell label="Conversations" value={stats.totalConversations} />
              <StatCell label="Messages (24h)" value={stats.messagesLast24h} />
              <StatCell
                label="Storage used"
                value={`${(stats.storageBytes / (1024 * 1024)).toFixed(2)} MB`}
              />
            </div>
          )}

          {/* System & DB health */}
          {health && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 px-5 py-4 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    System &amp; database healthy
                  </p>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    Migrations: {String(health.migrationsApplied ?? 0)} · Realtime sockets: {String(health.realtimeConnections ?? 0)} · 5xx Errors: {workerErrors.length}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadAdminData()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-900"
              >
                <Activity className="h-3.5 w-3.5" />
                Refresh
              </button>
            </div>
          )}

          {/* Announcements publisher */}
          <section className="rounded-2xl border border-slate-200 p-5 dark:border-slate-800">
            <h3 className="flex items-center gap-2 font-display text-sm font-bold text-slate-900 dark:text-slate-100">
              <Megaphone className="h-4 w-4 text-blue-600" />
              System announcements ({announcements.length})
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const res = await api.adminCreateAnnouncement(annTitle, annBody);
                  setAnnouncements((prev) => [res.announcement, ...prev]);
                  setAnnTitle('');
                  setAnnBody('');
                  setToastMessage('Announcement published.');
                } catch (err) {
                  setToastMessage(err instanceof ApiError ? err.message : 'Failed to publish.');
                }
              }}
              className="mt-3 grid gap-3 sm:grid-cols-3"
            >
              <input
                required
                placeholder="Announcement title"
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
              />
              <input
                required
                placeholder="Announcement message"
                value={annBody}
                onChange={(e) => setAnnBody(e.target.value)}
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
              />
              <button
                type="submit"
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                Publish announcement
              </button>
            </form>
          </section>

          {/* User management */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                User directory &amp; moderation
              </h3>
              <div className="relative w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  placeholder="Filter users..."
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
            </div>

            <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-900">
                  <tr>
                    <th className="px-4 py-3 font-semibold">User</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Role</th>
                    <th className="px-4 py-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredUsers.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                      <td className="px-4 py-3">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">{u.displayName}</span>
                        <span className="ml-2 font-mono text-slate-500">@{u.username}</span>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`font-medium ${
                            u.status === 'suspended' ? 'text-red-600' : 'text-emerald-600'
                          }`}
                        >
                          {u.status === 'suspended' ? 'Suspended' : u.isOnline ? 'Online' : 'Active'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-500">{u.adminRole ?? 'member'}</td>
                      <td className="px-4 py-3 text-right">
                        {u.id !== user?.id && (
                          <button
                            type="button"
                            onClick={async () => {
                              const suspend = u.status !== 'suspended';
                              await api.adminModerateUser(u.id, suspend, suspend ? 'Moderated by admin' : undefined);
                              await loadAdminData();
                              setToastMessage(suspend ? `Suspended @${u.username}` : `Restored @${u.username}`);
                            }}
                            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                              u.status === 'suspended'
                                ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                : 'bg-red-50 text-red-700 hover:bg-red-100'
                            }`}
                          >
                            {u.status === 'suspended' ? (
                              <>
                                <UserCheck className="h-3 w-3" /> Restore
                              </>
                            ) : (
                              <>
                                <UserX className="h-3 w-3" /> Suspend
                              </>
                            )}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Reports queue */}
          <section className="space-y-3">
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
              Moderation reports ({reports.length})
            </h3>
            {reports.length === 0 ? (
              <p className="text-xs text-slate-500">No reports submitted.</p>
            ) : (
              <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {reports.map((r) => (
                  <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-slate-100">
                        @{r.reporterUsername} reported @{r.targetUsername ?? 'unknown'} · <span className="uppercase">{r.status}</span>
                      </p>
                      <p className="mt-0.5 text-slate-600 dark:text-slate-400">{r.reason}</p>
                    </div>
                    {r.status === 'open' && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            await api.adminUpdateReport(r.id, 'resolved', 'Resolved by moderator');
                            await loadAdminData();
                          }}
                          className="rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white"
                        >
                          Resolve
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.adminUpdateReport(r.id, 'dismissed', 'No action required');
                            await loadAdminData();
                          }}
                          className="rounded-lg border border-slate-200 px-3 py-1.5 font-semibold dark:border-slate-700"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Audit logs */}
          <section className="space-y-3">
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">Audit logs</h3>
            <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 text-xs dark:divide-slate-800 dark:border-slate-800">
              {auditLogs.length === 0 ? (
                <p className="px-4 py-6 text-slate-500">No audit events recorded.</p>
              ) : (
                auditLogs.map((a) => (
                  <div key={a.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <div>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{a.action}</span>
                      <span className="ml-2 text-slate-500">
                        by @{a.actorUsername ?? 'system'} on {a.targetType}:{a.targetId ?? '-'}
                      </span>
                    </div>
                    <span className="font-mono tabular-nums text-slate-400">
                      {new Date(a.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>

          {workerErrors.length > 0 && (
            <section className="space-y-2">
              <h3 className="flex items-center gap-2 font-display text-sm font-bold text-red-600">
                <AlertTriangle className="h-4 w-4" />
                Recent server errors
              </h3>
              <div className="rounded-2xl border border-red-200 p-4 font-mono text-xs text-red-700 dark:border-red-900 dark:text-red-300">
                {workerErrors.map((e) => (
                  <div key={e.requestId}>
                    [{e.requestId}] {e.method} {e.route} ({e.status}): {e.message}
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </SectionShell>
  );
}

function StatCell({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
      <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-1 font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
        {value}
      </p>
    </div>
  );
}
