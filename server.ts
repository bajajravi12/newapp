import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { WebSocketServer } from 'ws';
import { createServer as createViteServer } from 'vite';
import { createLocalDatabase } from './server/db/client';
import { runMigrations, seedInitialContacts } from './server/db/migrate';
import { RealtimeHub } from './server/realtime/hub';
import { createApiRouter, extractTokenFromRequest } from './server/routes/api';
import { verifySessionToken } from './server/services/authService';

export async function createAarviServer(options?: { dbPath?: string; uploadsDir?: string }) {
  const db = createLocalDatabase(options?.dbPath);
  await runMigrations(db);
  await seedInitialContacts(db);

  const hub = new RealtimeHub(db);
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  const uploadsDir = options?.uploadsDir ?? path.resolve(process.cwd(), 'data', 'uploads');
  app.use('/api', createApiRouter({ db, hub, uploadsDir }));

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', async (req, socket, head) => {
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }
      const token =
        url.searchParams.get('token') ||
        extractTokenFromRequest(req as unknown as express.Request);
      if (!token) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      const ctx = await verifySessionToken(db, token);
      if (!ctx) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        void hub.registerConnection(ws, {
          userId: ctx.user.id,
          sessionId: ctx.sessionId,
          displayName: ctx.user.displayName,
        });
      });
    } catch {
      socket.destroy();
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  } else if (!options?.dbPath) {
    // Mount Vite middleware when running the live dev server
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  return { app, httpServer, db, hub, wss };
}

const isDirectEntry =
  process.argv[1] &&
  (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.js'));

if (isDirectEntry) {
  const port = Number(process.env.PORT ?? 3000);
  createAarviServer()
    .then(({ httpServer }) => {
      httpServer.listen(port, '0.0.0.0', () => {
        console.log(`AARVI LIVE server listening on http://0.0.0.0:${port}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start AARVI LIVE server:', err);
      process.exit(1);
    });
}
