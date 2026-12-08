import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Check, Copy, KeyRound, MessageSquare, ShieldCheck } from 'lucide-react';
import { api, ApiError } from '../api/client';
import { useApp } from '../context/AppContext';
import type { PublicUser } from '../../shared/types';

export function AuthPage({ initialMode = 'login' }: { initialMode?: 'login' | 'register' | 'recover' }) {
  const navigate = useNavigate();
  const { setAuthSession } = useApp();

  const [mode, setMode] = useState<'login' | 'register' | 'recover'>(initialMode);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [issuedRecoveryKey, setIssuedRecoveryKey] = useState<string | null>(null);
  const [pendingSession, setPendingSession] = useState<{ user: PublicUser; token: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  useEffect(() => {
    setMode(initialMode);
    setError(null);
    setSuccessMsg(null);
  }, [initialMode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    const cleanUsername = username.trim().toLowerCase();

    if (mode === 'login') {
      if (!cleanUsername || !password) {
        setError('Please enter both your username and password.');
        return;
      }
      setLoading(true);
      try {
        const res = await api.login({
          username: cleanUsername,
          password,
          deviceName: navigator.platform || 'Web Browser',
        });
        setSuccessMsg('Login successful. Opening AARVI LIVE...');
        setAuthSession(res.user, res.token);
        navigate('/', { replace: true });
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Invalid username or password.');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (mode === 'register') {
      const cleanDisplay = displayName.trim().replace(/\s+/g, ' ');
      if (!/^[a-z0-9_]{3,24}$/.test(cleanUsername)) {
        setError('Username must be 3 to 24 characters using only lowercase letters, numbers, or underscores.');
        return;
      }
      if (cleanDisplay.length < 2 || cleanDisplay.length > 50) {
        setError('Display name must be between 2 and 50 characters.');
        return;
      }
      if (password.length < 8 || password.length > 128) {
        setError('Password must be between 8 and 128 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }

      setLoading(true);
      try {
        const res = await api.register({
          username: cleanUsername,
          displayName: cleanDisplay,
          password,
          confirmPassword,
          deviceName: navigator.platform || 'Web Browser',
        });
        setSuccessMsg('Account created successfully.');
        setIssuedRecoveryKey(res.recoveryKey);
        setPendingSession({ user: res.user, token: res.token });
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Unable to create account.');
      } finally {
        setLoading(false);
      }
      return;
    }

    // Recover mode
    if (!cleanUsername || !recoveryKey.trim() || newPassword.length < 8) {
      setError('Enter your username, recovery key, and a new password (minimum 8 characters).');
      return;
    }
    setLoading(true);
    try {
      const res = await api.recover({
        username: cleanUsername,
        recoveryKey: recoveryKey.trim(),
        newPassword,
      });
      setSuccessMsg(`Password updated. Your new recovery key is ${res.recoveryKey}. Save it before signing in.`);
      setMode('login');
      setPassword('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to complete request.');
    } finally {
      setLoading(false);
    }
  };

  const copyRecovery = async () => {
    if (!issuedRecoveryKey) return;
    await navigator.clipboard.writeText(issuedRecoveryKey).catch(() => {});
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 2000);
  };

  const finishRegistration = () => {
    if (pendingSession) {
      setAuthSession(pendingSession.user, pendingSession.token);
    }
    navigate('/', { replace: true });
  };

  if (issuedRecoveryKey) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4 py-12 dark:bg-slate-950">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          {successMsg && (
            <div role="status" className="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
              {successMsg}
            </div>
          )}
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
            <KeyRound className="h-5 w-5" />
          </div>
          <h1 className="mt-5 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Save your recovery key
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            AARVI LIVE works without email or phone numbers. This one-time key is the only way to reset your password if you forget it.
          </p>

          <div className="mt-5 flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 font-mono text-sm font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
            <span className="select-all truncate">{issuedRecoveryKey}</span>
            <button
              type="button"
              onClick={copyRecovery}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              {copiedKey ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedKey ? 'Copied' : 'Copy'}
            </button>
          </div>

          <button
            type="button"
            onClick={finishRegistration}
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-700"
          >
            Continue to AARVI LIVE
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen grid lg:grid-cols-2 bg-white dark:bg-slate-950">
      {/* Left editorial brand column */}
      <div className="hidden lg:flex flex-col justify-between border-r border-slate-200 bg-slate-50 p-12 dark:border-slate-800 dark:bg-slate-900/50">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white">
            <MessageSquare className="h-5 w-5" />
          </div>
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
            AARVI LIVE
          </span>
        </div>

        <div className="max-w-md">
          <h2 className="font-display text-4xl font-bold tracking-tight text-slate-900 dark:text-slate-100 [text-wrap:balance]">
            Direct, reliable messaging built for real teams.
          </h2>
          <p className="mt-4 text-base leading-relaxed text-slate-600 dark:text-slate-400">
            Instant WebSocket delivery, private groups, file and voice sharing, and peer-to-peer calling without requiring external email or phone verification.
          </p>

          <div className="mt-8 grid grid-cols-2 gap-6 border-t border-slate-200 pt-8 dark:border-slate-800">
            <div>
              <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">Username Accounts</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                PBKDF2-SHA256 authentication with per-device session revocation.
              </p>
            </div>
            <div>
              <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">Idempotent Sync</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Cursor-based reconnect recovery so messages are never duplicated or dropped.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          <span>Transport-encrypted sessions · Configurable WebRTC calling · Role-checked groups</span>
        </div>
      </div>

      {/* Right form column */}
      <div className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-center gap-2.5 lg:hidden">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white">
              <MessageSquare className="h-4 w-4" />
            </div>
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
              AARVI LIVE
            </span>
          </div>

          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {mode === 'login' ? 'Sign in to AARVI LIVE' : mode === 'register' ? 'Create your account' : 'Recover account access'}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
            {mode === 'login'
              ? 'Enter your username and password to open your workspace.'
              : mode === 'register'
              ? 'Choose a unique username and display name. No email or phone required.'
              : 'Use your username and one-time recovery key to set a new password.'}
          </p>

          {/* Segmented mode switch */}
          <div className="mt-6 grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800/80">
            <button
              type="button"
              onClick={() => { setMode('login'); setError(null); setSuccessMsg(null); }}
              className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                mode === 'login'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Login
            </button>
            <button
              type="button"
              onClick={() => { setMode('register'); setError(null); setSuccessMsg(null); }}
              className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                mode === 'register'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Sign up
            </button>
            <button
              type="button"
              onClick={() => { setMode('recover'); setError(null); setSuccessMsg(null); }}
              className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                mode === 'recover'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Recover
            </button>
          </div>

          {error && (
            <div role="alert" className="mt-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </div>
          )}

          {successMsg && (
            <div role="status" className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
              {successMsg}
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
            <div>
              <label htmlFor="auth-username" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Username
              </label>
              <input
                id="auth-username"
                type="text"
                autoComplete="username"
                required
                placeholder="e.g. priya_sharma"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>

            {mode === 'register' && (
              <div>
                <label htmlFor="auth-displayname" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Display Name
                </label>
                <input
                  id="auth-displayname"
                  type="text"
                  required
                  placeholder="e.g. Priya Sharma"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            {mode !== 'recover' ? (
              <>
                <div>
                  <label htmlFor="auth-password" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Password
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    required
                    minLength={8}
                    placeholder={mode === 'login' ? 'Enter your password' : 'Minimum 8 characters'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>

                {mode === 'register' && (
                  <div>
                    <label htmlFor="auth-confirm-password" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Confirm Password
                    </label>
                    <input
                      id="auth-confirm-password"
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={8}
                      placeholder="Re-enter your password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                )}
              </>
            ) : (
              <>
                <div>
                  <label htmlFor="auth-recovery-key" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Recovery key
                  </label>
                  <input
                    id="auth-recovery-key"
                    type="text"
                    required
                    placeholder="AARVI-XXXX-XXXX-XXXX"
                    value={recoveryKey}
                    onChange={(e) => setRecoveryKey(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="auth-new-password" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    New password
                  </label>
                  <input
                    id="auth-new-password"
                    type="password"
                    required
                    minLength={8}
                    placeholder="Minimum 8 characters"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
            >
              {loading
                ? 'Working...'
                : mode === 'login'
                ? 'Login'
                : mode === 'register'
                ? 'Create account'
                : 'Reset password'}
            </button>
          </form>

          <p className="mt-6 text-center text-xs text-slate-500 dark:text-slate-400">
            {mode === 'login' ? (
              <>
                New here?{' '}
                <Link to="/register" onClick={() => setMode('register')} className="font-semibold text-blue-600 hover:underline">
                  Create an account
                </Link>
              </>
            ) : (
              <>
                Already registered?{' '}
                <Link to="/login" onClick={() => setMode('login')} className="font-semibold text-blue-600 hover:underline">
                  Login
                </Link>
              </>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
