import type { D1LikeDatabase } from '../server/db/types';

export interface DurableObjectStubLike {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStubLike;
}

export interface WorkerEnv {
  DB: D1LikeDatabase;
  CHAT_HUB: DurableObjectNamespaceLike;
  ASSETS?: { fetch(req: Request): Promise<Response> };
  SESSION_SECRET?: string;
  ADMIN_CLAIM_CODE?: string;
  WEBRTC_STUN_URL?: string;
  WEBRTC_TURN_URL?: string;
  WEBRTC_TURN_USERNAME?: string;
  WEBRTC_TURN_CREDENTIAL?: string;
}
