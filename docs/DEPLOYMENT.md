# AARVI LIVE — Cloudflare Deployment & Operations Guide

## 1. Architecture Summary

AARVI LIVE shares a unified TypeScript core (`shared/types.ts`, `server/core/`, `server/services/`) across two runtimes:
- **Local / Node.js Runtime (`server.ts`)**: Express HTTP API, `ws` WebSocket hub, `node:sqlite` database, local `data/uploads/` media store, and Vite/dist SPA serving.
- **Cloudflare Edge Runtime (`worker/index.ts`)**: Cloudflare Worker entrypoint routing `/api/*` to D1 (`env.DB`) and R2 (`env.MEDIA_BUCKET`), and `/ws` upgrades to the `ChatRoomDO` Durable Object using the WebSocket Hibernation API.

## 2. Cloudflare Setup Commands

### A. Create D1 Databases (Staging & Production)
```bash
npx wrangler d1 create aarvi-live-db-staging
npx wrangler d1 create aarvi-live-db
```
Copy the resulting `database_id` values into `wrangler.jsonc`.

### B. Apply Additive Migrations
```bash
npx wrangler d1 migrations apply aarvi-live-db-staging --env staging --remote
npx wrangler d1 migrations apply aarvi-live-db --remote
```

### C. Create R2 Media Buckets (Optional)
```bash
npx wrangler r2 bucket create aarvi-live-media-staging
npx wrangler r2 bucket create aarvi-live-media
```
> If R2 is omitted, `/api/attachments` returns `503 R2_UNCONFIGURED` rather than storing unbounded binary blobs inside D1.

### D. Configure Production Secrets
Never commit secrets to GitHub. Set them via Wrangler:
```bash
npx wrangler secret put SESSION_SECRET
npx wrangler secret put ADMIN_CLAIM_CODE
npx wrangler secret put WEBRTC_TURN_URL
npx wrangler secret put WEBRTC_TURN_USERNAME
npx wrangler secret put WEBRTC_TURN_CREDENTIAL
```

> **WebRTC TURN Note**: STUN (`stun:stun.l.google.com:19302`) resolves peer addresses on standard NATs, but symmetric/corporate NATs require a configured TURN relay (`WEBRTC_TURN_URL`, `WEBRTC_TURN_USERNAME`, `WEBRTC_TURN_CREDENTIAL`) for reliable cross-network voice/video calling.

## 3. Build, Staging Deployment & Verification

```bash
# Typecheck frontend + Node server + Cloudflare Worker
npm run lint
npm run worker:check

# Run automated unit, integration, and component tests
npm run test:unit
npm run test:vitest

# Build production frontend bundle
npm run build

# Deploy to staging first
npx wrangler deploy --env staging

# Verify staging health
curl -s https://aarvi-live-staging.<your-subdomain>.workers.dev/api/health?deep=1
```

## 4. Production Deployment & Rollback

```bash
# Promote to production after staging checks pass
npx wrangler deploy

# Verify health
curl -s https://aarvi-live.<your-subdomain>.workers.dev/api/health?deep=1

# Rollback to previous Worker version if needed
npx wrangler deployments list
npx wrangler rollback <DEPLOYMENT_VERSION_ID>
```
