import test from 'node:test';
import assert from 'node:assert/strict';
import { generateRecoveryKey, hashPassword, hashToken, verifyPassword } from '../server/core/crypto';
import {
  normalizeUsername,
  validateAttachmentUpload,
  validateDisplayName,
  validateMessageContent,
  validatePassword,
  validateSafeAvatarUrl,
} from '../server/core/validation';
import { LocalSqliteD1Adapter } from '../server/db/client';
import { runMigrations } from '../server/db/migrate';

test('PBKDF2-SHA256 password hashing verifies correct password and rejects wrong password', async () => {
  const { hash, salt } = await hashPassword('StrongPass!2026');
  assert.notEqual(hash, 'StrongPass!2026');
  assert.equal(await verifyPassword('StrongPass!2026', hash, salt), true);
  assert.equal(await verifyPassword('WrongPass!2026', hash, salt), false);
});

test('recovery key format and token hashing are deterministic', async () => {
  const key = generateRecoveryKey();
  assert.match(key, /^AARVI-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  const h1 = await hashToken(key);
  const h2 = await hashToken(key);
  assert.equal(h1, h2);
});

test('validation enforces username, password, URL safety, and file upload rules', () => {
  assert.equal(normalizeUsername('  Alice_01 '), 'alice_01');
  assert.throws(() => normalizeUsername('a!'));
  assert.equal(validateDisplayName('  Priya   Sharma '), 'Priya Sharma');
  assert.throws(() => validatePassword('short'));
  assert.equal(validateMessageContent('  Hello world  '), 'Hello world');
  assert.throws(() => validateMessageContent('   '));
  assert.throws(() => validateSafeAvatarUrl('javascript:alert(1)'));
  assert.equal(validateSafeAvatarUrl('/api/attachments/att_1'), '/api/attachments/att_1');

  const okFile = validateAttachmentUpload('report (final).pdf', 'application/pdf', 1024);
  assert.equal(okFile.safeName, 'report_final_.pdf');
  assert.throws(() => validateAttachmentUpload('evil.exe', 'application/x-msdownload', 100));
  assert.throws(() => validateAttachmentUpload('huge.png', 'image/png', 20 * 1024 * 1024));
});

test('database migrations are idempotent across repeated executions', async () => {
  const db = new LocalSqliteD1Adapter(':memory:');
  try {
    const first = await runMigrations(db);
    assert.ok(first.applied.length >= 2);
    const second = await runMigrations(db);
    assert.equal(second.applied.length, 0);

    const tables = await db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all<{ name: string }>();
    const names = new Set(tables.results.map((r) => r.name));
    for (const required of [
      'users',
      'user_sessions',
      'conversations',
      'groups',
      'messages',
      'message_reactions',
      'message_receipts',
      'attachments',
      'calls',
      'audit_logs',
      'admin_roles',
    ]) {
      assert.ok(names.has(required), `Missing table ${required}`);
    }
  } finally {
    db.close();
  }
});
