import type { D1LikeDatabase } from '../db/types';
import {
  generateId,
  generateRecoveryKey,
  generateToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from '../core/crypto';
import { AppError } from '../core/errors';
import {
  normalizeUsername,
  validateDisplayName,
  validatePassword,
  validateSafeAvatarUrl,
} from '../core/validation';
import type { AdminRole, PublicUser, SessionInfo, UserSettings } from '../../shared/types';

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const LOGIN_RATE_WINDOW_MS = 10 * 60 * 1000; // 10 min
const MAX_LOGIN_ATTEMPTS = 12;

export interface AuthenticatedContext {
  user: PublicUser;
  sessionId: string;
  adminRole: AdminRole | null;
}

export async function checkRateLimit(
  db: D1LikeDatabase,
  key: string,
  limit: number,
  windowMs: number
): Promise<void> {
  const now = Date.now();
  const row = await db
    .prepare('SELECT key, count, window_start FROM rate_limits WHERE key = ?')
    .bind(key)
    .first<{ key: string; count: number; window_start: number }>();

  if (!row || now - row.window_start > windowMs) {
    await db
      .prepare(
        `INSERT INTO rate_limits (key, count, window_start) VALUES (?, 1, ?)
         ON CONFLICT(key) DO UPDATE SET count = 1, window_start = excluded.window_start`
      )
      .bind(key, now)
      .run();
    return;
  }

  if (row.count >= limit) {
    throw new AppError(
      429,
      'RATE_LIMITED',
      'Too many attempts. Please wait a few minutes before trying again.'
    );
  }

  await db
    .prepare('UPDATE rate_limits SET count = count + 1 WHERE key = ?')
    .bind(key)
    .run();
}

export async function clearRateLimit(db: D1LikeDatabase, key: string): Promise<void> {
  await db.prepare('DELETE FROM rate_limits WHERE key = ?').bind(key).run();
}

function mapUserRow(row: Record<string, unknown>, adminRole?: AdminRole | null): PublicUser {
  return {
    id: String(row.id),
    username: String(row.username),
    displayName: String(row.display_name),
    avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
    bio: String(row.bio ?? ''),
    isOnline: Boolean(row.is_online),
    lastSeenAt: row.last_seen_at ? Number(row.last_seen_at) : null,
    status: (row.status as 'active' | 'suspended') ?? 'active',
    createdAt: Number(row.created_at),
    adminRole: adminRole ?? null,
  };
}

export async function registerUser(
  db: D1LikeDatabase,
  input: {
    username: string;
    displayName: string;
    password: string;
    deviceName?: string;
    ipAddress?: string;
    userAgent?: string;
  }
): Promise<{ user: PublicUser; token: string; sessionId: string; recoveryKey: string }> {
  const username = normalizeUsername(input.username);
  const displayName = validateDisplayName(input.displayName);
  const password = validatePassword(input.password);

  const existing = await db
    .prepare('SELECT id FROM users WHERE LOWER(username) = ?')
    .bind(username)
    .first<{ id: string }>();
  if (existing) {
    throw new AppError(409, 'USERNAME_TAKEN', 'This username is already taken.');
  }

  const now = Date.now();
  const userId = generateId('usr');
  const { hash, salt } = await hashPassword(password);
  const recoveryKey = generateRecoveryKey();
  const recoveryCodeHash = await hashToken(recoveryKey);

  const token = generateToken(32);
  const tokenHash = await hashToken(token);
  const sessionId = generateId('ses');
  const savedConvId = generateId('conv');

  await db.batch([
    db
      .prepare(
        `INSERT INTO users (
          id, username, display_name, avatar_url, bio, password_hash, password_salt,
          recovery_code_hash, status, is_online, last_seen_at, created_at, updated_at
        ) VALUES (?, ?, ?, NULL, '', ?, ?, ?, 'active', 1, ?, ?, ?)`
      )
      .bind(userId, username, displayName, hash, salt, recoveryCodeHash, now, now, now),
    db
      .prepare(`INSERT INTO user_settings (user_id, theme, updated_at) VALUES (?, 'light', ?)`)
      .bind(userId, now),
    db
      .prepare(
        `INSERT INTO user_sessions (
          id, user_id, token_hash, device_name, ip_address, user_agent, created_at, expires_at, last_active_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        sessionId,
        userId,
        tokenHash,
        (input.deviceName ?? 'Web Browser').slice(0, 80),
        (input.ipAddress ?? '').slice(0, 64),
        (input.userAgent ?? '').slice(0, 200),
        now,
        now + SESSION_TTL_MS,
        now
      ),
    db
      .prepare(
        `INSERT INTO user_devices (id, user_id, device_label, platform, last_ip, last_seen_at, created_at)
         VALUES (?, ?, ?, 'web', ?, ?, ?)`
      )
      .bind(generateId('dev'), userId, (input.deviceName ?? 'Web Browser').slice(0, 80), (input.ipAddress ?? '').slice(0, 64), now, now),
    // Personal Saved Messages workspace
    db
      .prepare(
        `INSERT INTO conversations (id, type, title, direct_key, created_by, last_seq, last_message_preview, last_message_at, created_at, updated_at)
         VALUES (?, 'saved', 'Saved Messages', ?, ?, 0, 'Personal notes and starred messages', ?, ?, ?)`
      )
      .bind(savedConvId, `saved:${userId}`, userId, now, now, now),
    db
      .prepare(
        `INSERT INTO conversation_members (conversation_id, user_id, role, unread_count, last_read_seq, joined_at)
         VALUES (?, ?, 'owner', 0, 0, ?)`
      )
      .bind(savedConvId, userId, now),
  ]);

  const userRow = await db.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first<Record<string, unknown>>();
  return {
    user: mapUserRow(userRow!, null),
    token,
    sessionId,
    recoveryKey,
  };
}

export async function loginUser(
  db: D1LikeDatabase,
  input: {
    username: string;
    password: string;
    deviceName?: string;
    ipAddress?: string;
    userAgent?: string;
  }
): Promise<{ user: PublicUser; token: string; sessionId: string }> {
  const username = normalizeUsername(input.username);
  const password = validatePassword(input.password);
  const rateKey = `login:${username}:${input.ipAddress ?? 'local'}`;
  await checkRateLimit(db, rateKey, MAX_LOGIN_ATTEMPTS, LOGIN_RATE_WINDOW_MS);

  const userRow = await db
    .prepare('SELECT * FROM users WHERE LOWER(username) = ?')
    .bind(username)
    .first<Record<string, unknown>>();

  if (!userRow) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid username or password.');
  }

  const valid = await verifyPassword(
    password,
    String(userRow.password_hash),
    String(userRow.password_salt)
  );
  if (!valid) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid username or password.');
  }

  if (userRow.status === 'suspended') {
    throw new AppError(
      403,
      'ACCOUNT_SUSPENDED',
      userRow.suspended_reason
        ? `Account suspended: ${String(userRow.suspended_reason)}`
        : 'This account has been suspended by an administrator.'
    );
  }

  await clearRateLimit(db, rateKey);

  const now = Date.now();
  const userId = String(userRow.id);
  const token = generateToken(32);
  const tokenHash = await hashToken(token);
  const sessionId = generateId('ses');

  const adminRow = await db
    .prepare('SELECT role FROM admin_roles WHERE user_id = ?')
    .bind(userId)
    .first<{ role: AdminRole }>();

  await db.batch([
    db
      .prepare('UPDATE users SET is_online = 1, last_seen_at = ?, updated_at = ? WHERE id = ?')
      .bind(now, now, userId),
    db
      .prepare(
        `INSERT INTO user_sessions (
          id, user_id, token_hash, device_name, ip_address, user_agent, created_at, expires_at, last_active_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        sessionId,
        userId,
        tokenHash,
        (input.deviceName ?? 'Web Browser').slice(0, 80),
        (input.ipAddress ?? '').slice(0, 64),
        (input.userAgent ?? '').slice(0, 200),
        now,
        now + SESSION_TTL_MS,
        now
      ),
  ]);

  return {
    user: mapUserRow({ ...userRow, is_online: 1, last_seen_at: now }, adminRow?.role ?? null),
    token,
    sessionId,
  };
}

export async function verifySessionToken(
  db: D1LikeDatabase,
  rawToken: string
): Promise<AuthenticatedContext | null> {
  if (!rawToken || rawToken.length < 16) return null;
  const tokenHash = await hashToken(rawToken);
  const now = Date.now();

  const row = await db
    .prepare(
      `SELECT
         s.id as session_id, s.expires_at, s.revoked_at,
         u.*,
         a.role as admin_role
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN admin_roles a ON a.user_id = u.id
       WHERE s.token_hash = ?`
    )
    .bind(tokenHash)
    .first<Record<string, unknown>>();

  if (!row) return null;
  if (row.revoked_at !== null && row.revoked_at !== undefined) return null;
  if (Number(row.expires_at) < now) return null;
  if (row.status === 'suspended') return null;

  const sessionId = String(row.session_id);
  // Throttle last_active_at writes to once per minute
  const lastActive = Number(row.last_seen_at ?? 0);
  if (now - lastActive > 60_000) {
    await db
      .prepare('UPDATE user_sessions SET last_active_at = ? WHERE id = ?')
      .bind(now, sessionId)
      .run();
  }

  return {
    user: mapUserRow(row, (row.admin_role as AdminRole | null) ?? null),
    sessionId,
    adminRole: (row.admin_role as AdminRole | null) ?? null,
  };
}

export async function revokeSession(db: D1LikeDatabase, sessionId: string, userId: string): Promise<void> {
  await db
    .prepare('UPDATE user_sessions SET revoked_at = ? WHERE id = ? AND user_id = ?')
    .bind(Date.now(), sessionId, userId)
    .run();
}

export async function revokeAllSessions(db: D1LikeDatabase, userId: string): Promise<void> {
  const now = Date.now();
  await db.batch([
    db
      .prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .bind(now, userId),
    db
      .prepare('UPDATE users SET is_online = 0, last_seen_at = ? WHERE id = ?')
      .bind(now, userId),
  ]);
}

export async function listUserSessions(
  db: D1LikeDatabase,
  userId: string,
  currentSessionId: string
): Promise<SessionInfo[]> {
  const now = Date.now();
  const { results } = await db
    .prepare(
      `SELECT id, device_name, ip_address, user_agent, created_at, last_active_at, expires_at
       FROM user_sessions
       WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
       ORDER BY last_active_at DESC
       LIMIT 25`
    )
    .bind(userId, now)
    .all<Record<string, unknown>>();

  return results.map((r) => ({
    id: String(r.id),
    deviceName: String(r.device_name),
    ipAddress: String(r.ip_address ?? ''),
    userAgent: String(r.user_agent ?? ''),
    createdAt: Number(r.created_at),
    lastActiveAt: Number(r.last_active_at),
    expiresAt: Number(r.expires_at),
    isCurrent: String(r.id) === currentSessionId,
  }));
}

export async function changeUserPassword(
  db: D1LikeDatabase,
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const validatedNew = validatePassword(newPassword);
  const row = await db
    .prepare('SELECT password_hash, password_salt FROM users WHERE id = ?')
    .bind(userId)
    .first<{ password_hash: string; password_salt: string }>();

  if (!row) throw new AppError(404, 'NOT_FOUND', 'User not found.');
  const ok = await verifyPassword(currentPassword, row.password_hash, row.password_salt);
  if (!ok) throw new AppError(401, 'INVALID_PASSWORD', 'Current password is incorrect.');

  const { hash, salt } = await hashPassword(validatedNew);
  await db
    .prepare('UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?')
    .bind(hash, salt, Date.now(), userId)
    .run();
}

export async function recoverAccountPassword(
  db: D1LikeDatabase,
  input: { username: string; recoveryKey: string; newPassword: string; ipAddress?: string }
): Promise<{ recoveryKey: string }> {
  const username = normalizeUsername(input.username);
  const newPassword = validatePassword(input.newPassword);
  const rateKey = `recover:${username}:${input.ipAddress ?? 'local'}`;
  await checkRateLimit(db, rateKey, 6, LOGIN_RATE_WINDOW_MS);

  const user = await db
    .prepare('SELECT id, recovery_code_hash, status FROM users WHERE LOWER(username) = ?')
    .bind(username)
    .first<{ id: string; recovery_code_hash: string; status: string }>();

  if (!user) {
    throw new AppError(401, 'INVALID_RECOVERY', 'Invalid username or recovery key.');
  }
  if (user.status === 'suspended') {
    throw new AppError(403, 'ACCOUNT_SUSPENDED', 'Suspended accounts cannot be recovered.');
  }

  const providedHash = await hashToken((input.recoveryKey ?? '').trim().toUpperCase());
  if (providedHash !== user.recovery_code_hash) {
    throw new AppError(401, 'INVALID_RECOVERY', 'Invalid username or recovery key.');
  }

  await clearRateLimit(db, rateKey);
  const { hash, salt } = await hashPassword(newPassword);
  const nextRecoveryKey = generateRecoveryKey();
  const nextRecoveryHash = await hashToken(nextRecoveryKey);
  const now = Date.now();

  await db.batch([
    db
      .prepare(
        `UPDATE users SET password_hash = ?, password_salt = ?, recovery_code_hash = ?, updated_at = ? WHERE id = ?`
      )
      .bind(hash, salt, nextRecoveryHash, now, user.id),
    db
      .prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .bind(now, user.id),
  ]);

  return { recoveryKey: nextRecoveryKey };
}

export async function regenerateRecoveryKey(db: D1LikeDatabase, userId: string): Promise<string> {
  const nextKey = generateRecoveryKey();
  const nextHash = await hashToken(nextKey);
  await db
    .prepare('UPDATE users SET recovery_code_hash = ?, updated_at = ? WHERE id = ?')
    .bind(nextHash, Date.now(), userId)
    .run();
  return nextKey;
}

export async function getUserSettings(db: D1LikeDatabase, userId: string): Promise<UserSettings> {
  const row = await db
    .prepare('SELECT * FROM user_settings WHERE user_id = ?')
    .bind(userId)
    .first<Record<string, unknown>>();
  if (!row) {
    return {
      theme: 'light',
      lastSeenVisibility: 'everyone',
      profilePhotoVisibility: 'everyone',
      readReceiptsEnabled: true,
      typingIndicatorsEnabled: true,
      desktopNotifications: true,
      soundNotifications: true,
    };
  }
  return {
    theme: (row.theme as UserSettings['theme']) ?? 'light',
    lastSeenVisibility: (row.last_seen_visibility as UserSettings['lastSeenVisibility']) ?? 'everyone',
    profilePhotoVisibility: (row.profile_photo_visibility as UserSettings['profilePhotoVisibility']) ?? 'everyone',
    readReceiptsEnabled: Boolean(row.read_receipts_enabled),
    typingIndicatorsEnabled: Boolean(row.typing_indicators_enabled),
    desktopNotifications: Boolean(row.desktop_notifications),
    soundNotifications: Boolean(row.sound_notifications),
  };
}

export async function updateUserSettings(
  db: D1LikeDatabase,
  userId: string,
  patch: Partial<UserSettings>
): Promise<UserSettings> {
  const current = await getUserSettings(db, userId);
  const merged: UserSettings = {
    theme: patch.theme && ['light', 'dark', 'system'].includes(patch.theme) ? patch.theme : current.theme,
    lastSeenVisibility:
      patch.lastSeenVisibility && ['everyone', 'contacts', 'nobody'].includes(patch.lastSeenVisibility)
        ? patch.lastSeenVisibility
        : current.lastSeenVisibility,
    profilePhotoVisibility:
      patch.profilePhotoVisibility && ['everyone', 'contacts', 'nobody'].includes(patch.profilePhotoVisibility)
        ? patch.profilePhotoVisibility
        : current.profilePhotoVisibility,
    readReceiptsEnabled: patch.readReceiptsEnabled ?? current.readReceiptsEnabled,
    typingIndicatorsEnabled: patch.typingIndicatorsEnabled ?? current.typingIndicatorsEnabled,
    desktopNotifications: patch.desktopNotifications ?? current.desktopNotifications,
    soundNotifications: patch.soundNotifications ?? current.soundNotifications,
  };

  await db
    .prepare(
      `INSERT INTO user_settings (
        user_id, theme, last_seen_visibility, profile_photo_visibility,
        read_receipts_enabled, typing_indicators_enabled, desktop_notifications, sound_notifications, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        theme = excluded.theme,
        last_seen_visibility = excluded.last_seen_visibility,
        profile_photo_visibility = excluded.profile_photo_visibility,
        read_receipts_enabled = excluded.read_receipts_enabled,
        typing_indicators_enabled = excluded.typing_indicators_enabled,
        desktop_notifications = excluded.desktop_notifications,
        sound_notifications = excluded.sound_notifications,
        updated_at = excluded.updated_at`
    )
    .bind(
      userId,
      merged.theme,
      merged.lastSeenVisibility,
      merged.profilePhotoVisibility,
      merged.readReceiptsEnabled ? 1 : 0,
      merged.typingIndicatorsEnabled ? 1 : 0,
      merged.desktopNotifications ? 1 : 0,
      merged.soundNotifications ? 1 : 0,
      Date.now()
    )
    .run();

  return merged;
}

export async function updateProfile(
  db: D1LikeDatabase,
  userId: string,
  input: { displayName?: string; bio?: string; avatarUrl?: string | null }
): Promise<PublicUser> {
  const current = await db.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first<Record<string, unknown>>();
  if (!current) throw new AppError(404, 'NOT_FOUND', 'User not found.');

  const displayName =
    input.displayName !== undefined ? validateDisplayName(input.displayName) : String(current.display_name);
  const bio = input.bio !== undefined ? String(input.bio).trim().slice(0, 240) : String(current.bio ?? '');
  const avatarUrl =
    input.avatarUrl !== undefined
      ? validateSafeAvatarUrl(input.avatarUrl)
      : current.avatar_url
      ? String(current.avatar_url)
      : null;

  await db
    .prepare('UPDATE users SET display_name = ?, bio = ?, avatar_url = ?, updated_at = ? WHERE id = ?')
    .bind(displayName, bio, avatarUrl, Date.now(), userId)
    .run();

  const updated = await db
    .prepare(
      `SELECT u.*, a.role as admin_role FROM users u LEFT JOIN admin_roles a ON a.user_id = u.id WHERE u.id = ?`
    )
    .bind(userId)
    .first<Record<string, unknown>>();

  return mapUserRow(updated!, (updated?.admin_role as AdminRole | null) ?? null);
}

export async function searchUsers(
  db: D1LikeDatabase,
  viewerId: string,
  query: string,
  limit = 20
): Promise<PublicUser[]> {
  const clean = query.trim().toLowerCase();
  const cappedLimit = Math.min(Math.max(limit, 1), 40);

  // Prefix & indexed search on LOWER(username) or display_name, excluding blocked users who blocked viewer
  const pattern = clean ? `${clean}%` : '%';
  const containsPattern = clean ? `%${clean}%` : '%';

  const { results } = await db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.avatar_url, u.bio, u.is_online, u.last_seen_at, u.status, u.created_at,
              s.last_seen_visibility, s.profile_photo_visibility
       FROM users u
       LEFT JOIN user_settings s ON s.user_id = u.id
       WHERE u.id != ?
         AND u.status = 'active'
         AND NOT EXISTS (
           SELECT 1 FROM user_blocks b WHERE b.blocker_id = u.id AND b.blocked_id = ?
         )
         AND (LOWER(u.username) LIKE ? OR LOWER(u.display_name) LIKE ?)
       ORDER BY CASE WHEN LOWER(u.username) LIKE ? THEN 0 ELSE 1 END, u.is_online DESC, u.username ASC
       LIMIT ?`
    )
    .bind(viewerId, viewerId, containsPattern, containsPattern, pattern, cappedLimit)
    .all<Record<string, unknown>>();

  return results.map((r) => {
    const hidePhoto = r.profile_photo_visibility === 'nobody';
    const hideLastSeen = r.last_seen_visibility === 'nobody';
    return {
      id: String(r.id),
      username: String(r.username),
      displayName: String(r.display_name),
      avatarUrl: hidePhoto ? null : r.avatar_url ? String(r.avatar_url) : null,
      bio: String(r.bio ?? ''),
      isOnline: hideLastSeen ? false : Boolean(r.is_online),
      lastSeenAt: hideLastSeen ? null : r.last_seen_at ? Number(r.last_seen_at) : null,
      status: 'active',
      createdAt: Number(r.created_at),
    };
  });
}

export async function getBlockedUsers(db: D1LikeDatabase, userId: string): Promise<PublicUser[]> {
  const { results } = await db
    .prepare(
      `SELECT u.* FROM user_blocks b
       JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = ?
       ORDER BY b.created_at DESC`
    )
    .bind(userId)
    .all<Record<string, unknown>>();

  return results.map((r) => mapUserRow(r, null));
}

export async function toggleBlockUser(
  db: D1LikeDatabase,
  blockerId: string,
  targetUserId: string,
  block: boolean
): Promise<void> {
  if (blockerId === targetUserId) {
    throw new AppError(400, 'INVALID_TARGET', 'You cannot block yourself.');
  }
  if (block) {
    await db
      .prepare('INSERT OR IGNORE INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)')
      .bind(blockerId, targetUserId, Date.now())
      .run();
  } else {
    await db
      .prepare('DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?')
      .bind(blockerId, targetUserId)
      .run();
  }
}
