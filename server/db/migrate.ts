import fs from 'node:fs';
import path from 'node:path';
import type { D1LikeDatabase } from './client';
import { hashPassword, hashToken } from '../core/crypto';

export interface MigrationFile {
  version: number;
  name: string;
  sql: string;
}

export function loadMigrationsFromDisk(migrationsDir?: string): MigrationFile[] {
  const dir = migrationsDir ?? path.resolve(process.cwd(), 'migrations');
  if (!fs.existsSync(dir)) return [];
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  return files.map((file) => {
    const match = /^(\d+)_(.+)\.sql$/.exec(file);
    const version = match ? Number(match[1]) : 0;
    const name = match ? match[2] : file;
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    return { version, name, sql };
  });
}

export async function runMigrations(db: D1LikeDatabase, migrations?: MigrationFile[]): Promise<{ applied: number[] }> {
  const list = migrations ?? loadMigrationsFromDisk();
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    );
  `);

  const existing = await db.prepare('SELECT version FROM schema_migrations').all<{ version: number }>();
  const appliedSet = new Set(existing.results.map((r) => r.version));
  const newlyApplied: number[] = [];

  for (const mig of list) {
    if (appliedSet.has(mig.version)) continue;
    await db.exec(mig.sql);
    await db
      .prepare('INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
      .bind(mig.version, mig.name, Date.now())
      .run();
    newlyApplied.push(mig.version);
  }

  return { applied: newlyApplied };
}

export async function seedInitialContacts(db: D1LikeDatabase): Promise<void> {
  const countRow = await db.prepare('SELECT COUNT(*) as cnt FROM users').first<{ cnt: number }>();
  if (countRow && countRow.cnt > 0) return;

  const now = Date.now();
  // Seeded workspace collaborators for immediate exploration & multi-account testing.
  // Passwords are PBKDF2-SHA256 hashed; never stored in plaintext.
  const seedUsers = [
    {
      id: 'user_priya',
      username: 'priya',
      displayName: 'Priya Sharma',
      avatarUrl: '/src/assets/images/avatar_priya_sharma_1796733274632.jpg',
      bio: 'Lead Product Designer · Design Systems & Mobile UX',
      recovery: 'AARVI-PRIYA-2026-DEMO',
    },
    {
      id: 'user_arjun',
      username: 'arjun',
      displayName: 'Arjun Mehta',
      avatarUrl: '/src/assets/images/avatar_arjun_mehta_1796733274959.jpg',
      bio: 'Principal Systems Architect · Realtime Infrastructure',
      recovery: 'AARVI-ARJUN-2026-DEMO',
    },
    {
      id: 'user_maya',
      username: 'maya',
      displayName: 'Maya Lin',
      avatarUrl: '/src/assets/images/avatar_maya_lin_1796733275943.jpg',
      bio: 'Engineering Lead · Security & Platform Reliability',
      recovery: 'AARVI-MAYA-2026-DEMO',
    },
  ];

  for (let i = 0; i < seedUsers.length; i++) {
    const u = seedUsers[i];
    const { hash, salt } = await hashPassword('AarviDemo!2026');
    const recoveryHash = await hashToken(u.recovery);
    await db
      .prepare(
        `INSERT OR IGNORE INTO users (
          id, username, display_name, avatar_url, bio, password_hash, password_salt,
          recovery_code_hash, status, is_online, last_seen_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`
      )
      .bind(
        u.id,
        u.username,
        u.displayName,
        u.avatarUrl,
        u.bio,
        hash,
        salt,
        recoveryHash,
        i === 0 ? 1 : 0,
        now - i * 180_000,
        now - 86_400_000 * 3,
        now
      )
      .run();

    await db
      .prepare(
        `INSERT OR IGNORE INTO user_settings (user_id, theme, updated_at) VALUES (?, 'light', ?)`
      )
      .bind(u.id, now)
      .run();
  }

  // Create a sample direct conversation between Priya and Arjun
  const dmId = 'conv_priya_arjun';
  await db
    .prepare(
      `INSERT OR IGNORE INTO conversations (
        id, type, title, direct_key, created_by, last_seq, last_message_id,
        last_message_preview, last_message_at, created_at, updated_at
      ) VALUES (?, 'direct', '', 'user_arjun:user_priya', 'user_priya', 2, 'msg_seed_2', ?, ?, ?, ?)`
    )
    .bind(
      dmId,
      'WebSocket sync and cursor pagination benchmarks look solid.',
      now - 120_000,
      now - 3600_000,
      now - 120_000
    )
    .run();

  await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO conversation_members (conversation_id, user_id, role, unread_count, last_read_seq, joined_at)
         VALUES (?, 'user_priya', 'member', 0, 2, ?)`
      )
      .bind(dmId, now - 3600_000),
    db
      .prepare(
        `INSERT OR IGNORE INTO conversation_members (conversation_id, user_id, role, unread_count, last_read_seq, joined_at)
         VALUES (?, 'user_arjun', 'member', 1, 1, ?)`
      )
      .bind(dmId, now - 3600_000),
    db
      .prepare(
        `INSERT OR IGNORE INTO messages (
          id, conversation_id, sender_id, client_message_id, seq, type, content, created_at, updated_at
        ) VALUES ('msg_seed_1', ?, 'user_arjun', 'seed-1', 1, 'text', ?, ?, ?)`
      )
      .bind(dmId, 'Morning Priya — ready for the AARVI LIVE launch review?', now - 240_000, now - 240_000),
    db
      .prepare(
        `INSERT OR IGNORE INTO messages (
          id, conversation_id, sender_id, client_message_id, seq, type, content, created_at, updated_at
        ) VALUES ('msg_seed_2', ?, 'user_priya', 'seed-2', 2, 'text', ?, ?, ?)`
      )
      .bind(dmId, 'WebSocket sync and cursor pagination benchmarks look solid.', now - 120_000, now - 120_000),
  ]);

  // Create a sample group chat: Product Launch
  const groupConvId = 'conv_group_launch';
  const groupId = 'grp_launch';
  await db
    .prepare(
      `INSERT OR IGNORE INTO conversations (
        id, type, title, created_by, last_seq, last_message_id,
        last_message_preview, last_message_at, created_at, updated_at
      ) VALUES (?, 'group', 'Product Launch', 'user_priya', 2, 'msg_grp_2', ?, ?, ?, ?)`
    )
    .bind(
      groupConvId,
      'Pinned: Release checklist & TURN server validation complete.',
      now - 60_000,
      now - 7200_000,
      now - 60_000
    )
    .run();

  await db
    .prepare(
      `INSERT OR IGNORE INTO groups (
        id, conversation_id, name, description, avatar_url, invite_code,
        require_approval, only_admins_post, announcement, announcement_updated_at,
        created_by, created_at, updated_at
      ) VALUES (?, ?, 'Product Launch', 'Core coordination channel for the AARVI LIVE release.', ?, 'AARVILAUNCH26', 0, 0, ?, ?, 'user_priya', ?, ?)`
    )
    .bind(
      groupId,
      groupConvId,
      '/src/assets/images/group_product_launch_1796733276961.jpg',
      'Release review starts at 10:00 AM UTC. Keep attachment uploads under 10 MB.',
      now - 300_000,
      now - 7200_000,
      now - 60_000
    )
    .run();

  await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO conversation_members (conversation_id, user_id, role, unread_count, last_read_seq, joined_at)
         VALUES (?, 'user_priya', 'owner', 0, 2, ?)`
      )
      .bind(groupConvId, now - 7200_000),
    db
      .prepare(
        `INSERT OR IGNORE INTO conversation_members (conversation_id, user_id, role, unread_count, last_read_seq, joined_at)
         VALUES (?, 'user_arjun', 'admin', 0, 2, ?)`
      )
      .bind(groupConvId, now - 7200_000),
    db
      .prepare(
        `INSERT OR IGNORE INTO conversation_members (conversation_id, user_id, role, unread_count, last_read_seq, joined_at)
         VALUES (?, 'user_maya', 'member', 1, 1, ?)`
      )
      .bind(groupConvId, now - 7200_000),
    db
      .prepare(
        `INSERT OR IGNORE INTO group_members (group_id, user_id, role, status, added_by, created_at, updated_at)
         VALUES (?, 'user_priya', 'owner', 'active', 'user_priya', ?, ?)`
      )
      .bind(groupId, now - 7200_000, now - 7200_000),
    db
      .prepare(
        `INSERT OR IGNORE INTO group_members (group_id, user_id, role, status, added_by, created_at, updated_at)
         VALUES (?, 'user_arjun', 'admin', 'active', 'user_priya', ?, ?)`
      )
      .bind(groupId, now - 7200_000, now - 7200_000),
    db
      .prepare(
        `INSERT OR IGNORE INTO group_members (group_id, user_id, role, status, added_by, created_at, updated_at)
         VALUES (?, 'user_maya', 'member', 'active', 'user_priya', ?, ?)`
      )
      .bind(groupId, now - 7200_000, now - 7200_000),
    db
      .prepare(
        `INSERT OR IGNORE INTO messages (
          id, conversation_id, sender_id, client_message_id, seq, type, content, created_at, updated_at
        ) VALUES ('msg_grp_1', ?, 'user_maya', 'grp-seed-1', 1, 'text', ?, ?, ?)`
      )
      .bind(groupConvId, 'Security audit passed on all conversation membership checks.', now - 180_000, now - 180_000),
    db
      .prepare(
        `INSERT OR IGNORE INTO messages (
          id, conversation_id, sender_id, client_message_id, seq, type, content, created_at, updated_at
        ) VALUES ('msg_grp_2', ?, 'user_priya', 'grp-seed-2', 2, 'text', ?, ?, ?)`
      )
      .bind(groupConvId, 'Pinned: Release checklist & TURN server validation complete.', now - 60_000, now - 60_000),
    db
      .prepare(
        `INSERT OR IGNORE INTO message_pinned (conversation_id, message_id, pinned_by, pinned_at)
         VALUES (?, 'msg_grp_2', 'user_priya', ?)`
      )
      .bind(groupConvId, now - 60_000),
  ]);
}
