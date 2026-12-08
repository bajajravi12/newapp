import type { D1LikeDatabase } from '../server/db/types';

export interface R2ObjectBodyLike {
  body: ReadableStream<Uint8Array>;
  httpMetadata?: { contentType?: string };
  size: number;
}

export interface R2BucketLike {
  put(key: string, value: ArrayBuffer | Uint8Array | ReadableStream, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<R2ObjectBodyLike | null>;
}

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
  MEDIA_BUCKET?: R2BucketLike;
  ASSETS?: { fetch(req: Request): Promise<Response> };
  SESSION_SECRET?: string;
  ADMIN_CLAIM_CODE?: string;
  WEBRTC_STUN_URL?: string;
  WEBRTC_TURN_URL?: string;
  WEBRTC_TURN_USERNAME?: string;
  WEBRTC_TURN_CREDENTIAL?: string;
}
