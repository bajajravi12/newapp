import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';
import { createAarviServer } from '../server';

async function startTestServer() {
  const tmpUploads = fs.mkdtempSync(path.join(os.tmpdir(), 'aarvi-uploads-'));
  const ctx = await createAarviServer({ dbPath: ':memory:', uploadsDir: tmpUploads });
  await new Promise<void>((resolve) => ctx.httpServer.listen(0, '127.0.0.1', resolve));
  const addr = ctx.httpServer.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsBaseUrl = `ws://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    wsBaseUrl,
    async stop() {
      ctx.wss.close();
      await new Promise<void>((resolve) => ctx.httpServer.close(() => resolve()));
      ctx.db.close();
      fs.rmSync(tmpUploads, { recursive: true, force: true });
    },
  };
}

async function apiJson<T = Record<string, unknown>>(
  baseUrl: string,
  pathStr: string,
  options?: { method?: string; token?: string; body?: unknown }
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${baseUrl}${pathStr}`, {
    method: options?.method ?? 'GET',
    headers: {
      ...(options?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options?.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options?.body ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

test('end-to-end auth, messaging, idempotency, pagination, groups, attachments, WebSocket sync, and admin security', async () => {
  const srv = await startTestServer();
  try {
    // 1. Health checks
    const health = await apiJson(srv.baseUrl, '/api/health?deep=1');
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);
    assert.equal(health.data.database, 'connected');

    // 2. Register Alice & Bob (and prevent duplicate username)
    const aliceReg = await apiJson<{ user: { id: string }; token: string; recoveryKey: string }>(
      srv.baseUrl,
      '/api/auth/register',
      {
        method: 'POST',
        body: { username: 'alice_test', displayName: 'Alice Test', password: 'Password!123',
          confirmPassword: 'Password!123',
        },
      }
    );
    assert.equal(aliceReg.status, 201);
    assert.ok(aliceReg.data.recoveryKey.startsWith('AARVI-'));

    const dupReg = await apiJson(srv.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { username: 'alice_test', displayName: 'Duplicate', password: 'Password!123',
          confirmPassword: 'Password!123',
        },
    });
    assert.equal(dupReg.status, 409);

    const bobReg = await apiJson<{ user: { id: string }; token: string }>(
      srv.baseUrl,
      '/api/auth/register',
      {
        method: 'POST',
        body: { username: 'bob_test', displayName: 'Bob Test', password: 'Password!123',
          confirmPassword: 'Password!123',
        },
      }
    );
    assert.equal(bobReg.status, 201);

    const charlieReg = await apiJson<{ user: { id: string }; token: string }>(
      srv.baseUrl,
      '/api/auth/register',
      {
        method: 'POST',
        body: { username: 'charlie_test', displayName: 'Charlie Test', password: 'Password!123',
          confirmPassword: 'Password!123',
        },
      }
    );
    assert.equal(charlieReg.status, 201);

    const aliceToken = aliceReg.data.token;
    const bobToken = bobReg.data.token;
    const charlieToken = charlieReg.data.token;

    // 3. Account recovery workflow
    const recoverRes = await apiJson<{ ok: boolean }>(srv.baseUrl, '/api/auth/recover', {
      method: 'POST',
      body: {
        username: 'alice_test',
        recoveryKey: aliceReg.data.recoveryKey,
        newPassword: 'NewPassword!456',
      },
    });
    assert.equal(recoverRes.status, 200);

    // Re-login Alice with new password
    const aliceLogin = await apiJson<{ token: string }>(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { username: 'alice_test', password: 'NewPassword!456' },
    });
    assert.equal(aliceLogin.status, 200);
    const activeAliceToken = aliceLogin.data.token;

    // 4. WebSocket connection for Bob receives realtime message from Alice
    const bobWsEvents: Array<{ type: string; [k: string]: unknown }> = [];
    const bobWs = new WebSocket(`${srv.wsBaseUrl}/ws?token=${encodeURIComponent(bobToken)}`);
    await new Promise<void>((resolve) => {
      bobWs.on('message', (raw) => {
        const ev = JSON.parse(String(raw));
        bobWsEvents.push(ev);
        if (ev.type === 'connected') resolve();
      });
    });

    // 5. Direct conversation + idempotent message send + pagination + reactions + receipts
    const dmRes = await apiJson<{ conversation: { id: string } }>(
      srv.baseUrl,
      '/api/conversations/direct',
      {
        method: 'POST',
        token: activeAliceToken,
        body: { targetUserId: bobReg.data.user.id },
      }
    );
    assert.equal(dmRes.status, 200);
    const convId = dmRes.data.conversation.id;

    const send1 = await apiJson<{ message: { id: string; seq: number }; duplicate: boolean }>(
      srv.baseUrl,
      `/api/conversations/${convId}/messages`,
      {
        method: 'POST',
        token: activeAliceToken,
        body: { clientMessageId: 'idem-001', content: 'Hello Bob realtime' },
      }
    );
    assert.equal(send1.status, 201);
    assert.equal(send1.data.duplicate, false);

    // Duplicate submission with same clientMessageId returns existing message without creating duplicate
    const sendDup = await apiJson<{ message: { id: string }; duplicate: boolean }>(
      srv.baseUrl,
      `/api/conversations/${convId}/messages`,
      {
        method: 'POST',
        token: activeAliceToken,
        body: { clientMessageId: 'idem-001', content: 'Hello Bob realtime' },
      }
    );
    assert.equal(sendDup.status, 200);
    assert.equal(sendDup.data.duplicate, true);
    assert.equal(sendDup.data.message.id, send1.data.message.id);

    // Verify Bob received message:new over WebSocket
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(bobWsEvents.some((e) => e.type === 'message:new'));

    // Send 4 more messages and test cursor pagination
    for (let i = 2; i <= 5; i++) {
      await apiJson(srv.baseUrl, `/api/conversations/${convId}/messages`, {
        method: 'POST',
        token: activeAliceToken,
        body: { clientMessageId: `idem-00${i}`, content: `Msg ${i}` },
      });
    }

    const page1 = await apiJson<{ messages: Array<{ seq: number }>; hasMore: boolean }>(
      srv.baseUrl,
      `/api/conversations/${convId}/messages?limit=3`,
      { token: bobToken }
    );
    assert.equal(page1.data.messages.length, 3);
    assert.equal(page1.data.hasMore, true);

    const page2 = await apiJson<{ messages: Array<{ seq: number }>; hasMore: boolean }>(
      srv.baseUrl,
      `/api/conversations/${convId}/messages?beforeSeq=${page1.data.messages[0].seq}&limit=3`,
      { token: bobToken }
    );
    assert.equal(page2.data.messages.length, 2);
    assert.equal(page2.data.hasMore, false);

    // Reactions & read receipts
    const rxn = await apiJson<{ reactions: Array<{ emoji: string; count: number }> }>(
      srv.baseUrl,
      `/api/messages/${send1.data.message.id}/reactions`,
      { method: 'POST', token: bobToken, body: { emoji: '👍' } }
    );
    assert.equal(rxn.status, 200);
    assert.equal(rxn.data.reactions[0].count, 1);

    const readRes = await apiJson<{ ok: boolean }>(srv.baseUrl, `/api/conversations/${convId}/read`, {
      method: 'POST',
      token: bobToken,
      body: { upToSeq: 5 },
    });
    assert.equal(readRes.status, 200);

    // 6. Group permissions & membership isolation
    const grpRes = await apiJson<{ conversation: { id: string; group: { id: string; inviteCode: string } } }>(
      srv.baseUrl,
      '/api/groups',
      {
        method: 'POST',
        token: activeAliceToken,
        body: { name: 'Alpha Squad', memberIds: [bobReg.data.user.id], onlyAdminsPost: true },
      }
    );
    assert.equal(grpRes.status, 201);
    const groupConvId = grpRes.data.conversation.id;
    const groupId = grpRes.data.conversation.group.id;

    // Non-admin Bob cannot post when onlyAdminsPost = true
    const bobPostDenied = await apiJson(srv.baseUrl, `/api/conversations/${groupConvId}/messages`, {
      method: 'POST',
      token: bobToken,
      body: { clientMessageId: 'bob-deny', content: 'Should fail' },
    });
    assert.equal(bobPostDenied.status, 403);

    // Charlie (non-member) cannot read group messages or modify group
    const charlieDenied = await apiJson(srv.baseUrl, `/api/conversations/${groupConvId}/messages`, {
      token: charlieToken,
    });
    assert.equal(charlieDenied.status, 403);

    const charlieUpdateDenied = await apiJson(srv.baseUrl, `/api/groups/${groupId}`, {
      method: 'PATCH',
      token: charlieToken,
      body: { name: 'Hacked' },
    });
    assert.equal(charlieUpdateDenied.status, 403);

    // 7. Attachment upload + ownership/conversation authorization
    const form = new FormData();
    form.append('file', new Blob(['hello aarvi attachment'], { type: 'text/plain' }), 'notes.txt');
    form.append('conversationId', convId);
    const uploadRes = await fetch(`${srv.baseUrl}/api/attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${activeAliceToken}` },
      body: form,
    });
    assert.equal(uploadRes.status, 201);
    const uploadJson = (await uploadRes.json()) as { attachment: { id: string } };

    // Bob (conversation member) can download; Charlie (non-member) gets 403
    const bobDl = await fetch(`${srv.baseUrl}/api/attachments/${uploadJson.attachment.id}`, {
      headers: { Authorization: `Bearer ${bobToken}` },
    });
    assert.equal(bobDl.status, 200);

    const charlieDl = await fetch(`${srv.baseUrl}/api/attachments/${uploadJson.attachment.id}`, {
      headers: { Authorization: `Bearer ${charlieToken}` },
    });
    assert.equal(charlieDl.status, 403);

    // 8. Admin claim & moderation security
    const adminDenied = await apiJson(srv.baseUrl, '/api/admin/overview', { token: activeAliceToken });
    assert.equal(adminDenied.status, 403);

    const claim1 = await apiJson<{ ok: boolean; role: string }>(srv.baseUrl, '/api/admin/claim', {
      method: 'POST',
      token: activeAliceToken,
      body: {},
    });
    assert.equal(claim1.status, 200);
    assert.equal(claim1.data.role, 'super_admin');

    // Second user cannot claim initial admin again
    const claim2 = await apiJson(srv.baseUrl, '/api/admin/claim', {
      method: 'POST',
      token: bobToken,
      body: {},
    });
    assert.equal(claim2.status, 403);

    // Admin suspends Charlie and Charlie's session immediately fails
    const suspendRes = await apiJson(srv.baseUrl, `/api/admin/users/${charlieReg.data.user.id}/moderate`, {
      method: 'POST',
      token: activeAliceToken,
      body: { suspend: true, reason: 'Test moderation' },
    });
    assert.equal(suspendRes.status, 200);

    const charlieAfterSuspend = await apiJson(srv.baseUrl, '/api/auth/me', { token: charlieToken });
    assert.equal(charlieAfterSuspend.status, 401);

    // 9. Clear chat is disabled and never clears existing messages
    const clearAttempt = await apiJson(srv.baseUrl, `/api/conversations/${convId}`, {
      method: 'PATCH',
      token: bobToken,
      body: { clearChat: true },
    });
    assert.equal(clearAttempt.status, 403);

    const msgsStillIntact = await apiJson<{ messages: Array<{ id: string }> }>(
      srv.baseUrl,
      `/api/conversations/${convId}/messages?limit=20`,
      { token: bobToken }
    );
    assert.equal(msgsStillIntact.status, 200);
    assert.equal(msgsStillIntact.data.messages.length, 5);

    // 10. Account deletion endpoints do not exist
    for (const delPath of ['/api/profile', '/api/auth/me', '/api/users/me', '/api/account']) {
      const delRes = await fetch(`${srv.baseUrl}${delPath}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${bobToken}` },
      });
      assert.equal(delRes.status, 404);
    }

    // 11. Confirm password mismatch & wrong credentials & logout session validation
    const missingConfirmReg = await apiJson(srv.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'dave_missing_confirm',
        displayName: 'Dave Missing Confirm',
        password: 'Password!123',
      },
    });
    assert.equal(missingConfirmReg.status, 400);

    const mismatchReg = await apiJson(srv.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        username: 'dave_test',
        displayName: 'Dave Test',
        password: 'Password!123',
        confirmPassword: 'Different!123',
      },
    });
    assert.equal(mismatchReg.status, 400);

    const badLogin = await apiJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { username: 'bob_test', password: 'WrongPassword!123' },
    });
    assert.equal(badLogin.status, 401);

    const validMe = await apiJson<{ authenticated: boolean; user: { username: string } }>(
      srv.baseUrl,
      '/api/auth/me',
      { token: bobToken }
    );
    assert.equal(validMe.status, 200);
    assert.equal(validMe.data.user.username, 'bob_test');

    const logoutRes = await apiJson(srv.baseUrl, '/api/auth/logout', {
      method: 'POST',
      token: bobToken,
    });
    assert.equal(logoutRes.status, 200);

    const revokedMe = await apiJson(srv.baseUrl, '/api/auth/me', { token: bobToken });
    assert.equal(revokedMe.status, 401);

    bobWs.close();
  } finally {
    await srv.stop();
  }
});

test('Cloudflare configuration preserves exact production D1 ID and excludes R2', () => {
  const wranglerRaw = fs.readFileSync(path.resolve(process.cwd(), 'wrangler.jsonc'), 'utf8');
  const wrangler = JSON.parse(wranglerRaw) as {
    name: string;
    d1_databases: Array<{ binding: string; database_name: string; database_id: string }>;
    r2_buckets?: unknown;
    env?: { staging?: { r2_buckets?: unknown } };
  };

  assert.equal(wrangler.name, 'aarvi-live');
  assert.equal(wrangler.d1_databases.length, 1);
  assert.equal(wrangler.d1_databases[0].binding, 'DB');
  assert.equal(wrangler.d1_databases[0].database_name, 'aarvi-live-db');
  assert.equal(wrangler.d1_databases[0].database_id, 'c9026a8c-790f-4b86-89f6-caad6648b021');
  assert.equal(wrangler.r2_buckets, undefined);
  assert.equal(wrangler.env?.staging?.r2_buckets, undefined);
  assert.equal(wranglerRaw.includes('MEDIA_BUCKET'), false);

  const workerIndex = fs.readFileSync(path.resolve(process.cwd(), 'worker/index.ts'), 'utf8');
  const workerTypes = fs.readFileSync(path.resolve(process.cwd(), 'worker/types.ts'), 'utf8');
  assert.equal(workerIndex.includes('MEDIA_BUCKET'), false);
  assert.equal(workerIndex.includes('r2Configured'), false);
  assert.equal(workerTypes.includes('MEDIA_BUCKET'), false);
  assert.equal(workerTypes.includes('R2Bucket'), false);
});
