import { AppError } from './errors';

export const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024; // 15 MB

export const ALLOWED_MIME_TYPES = new Set<string>([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/wav',
  'audio/webm',
  'audio/mp4',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/json',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/zip',
]);

export function normalizeUsername(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new AppError(400, 'INVALID_USERNAME', 'Username is required.');
  }
  const clean = raw.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(clean)) {
    throw new AppError(
      400,
      'INVALID_USERNAME',
      'Username must be 3 to 24 characters using only lowercase letters, numbers, or underscores.'
    );
  }
  return clean;
}

export function validateDisplayName(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new AppError(400, 'INVALID_DISPLAY_NAME', 'Display name is required.');
  }
  const clean = raw.trim().replace(/\s+/g, ' ');
  if (clean.length < 2 || clean.length > 50) {
    throw new AppError(400, 'INVALID_DISPLAY_NAME', 'Display name must be between 2 and 50 characters.');
  }
  return clean;
}

export function validatePassword(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new AppError(400, 'INVALID_PASSWORD', 'Password is required.');
  }
  if (raw.length < 8 || raw.length > 128) {
    throw new AppError(400, 'INVALID_PASSWORD', 'Password must be between 8 and 128 characters.');
  }
  return raw;
}

export function validateMessageContent(raw: unknown, allowEmpty = false): string {
  if (typeof raw !== 'string') {
    if (allowEmpty) return '';
    throw new AppError(400, 'INVALID_MESSAGE', 'Message content must be text.');
  }
  const trimmed = raw.trim();
  if (!allowEmpty && trimmed.length === 0) {
    throw new AppError(400, 'EMPTY_MESSAGE', 'Message cannot be empty.');
  }
  if (trimmed.length > 8000) {
    throw new AppError(400, 'MESSAGE_TOO_LONG', 'Message exceeds 8,000 character limit.');
  }
  return trimmed;
}

export function validateSafeAvatarUrl(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw !== 'string') {
    throw new AppError(400, 'INVALID_URL', 'Avatar URL must be a string.');
  }
  const trimmed = raw.trim();
  if (trimmed.startsWith('/api/attachments/') || trimmed.startsWith('/src/assets/')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // ignore
  }
  throw new AppError(400, 'INVALID_URL', 'Unsupported avatar URL protocol.');
}

export function sanitizeFileName(name: string): string {
  return name
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .slice(0, 120) || 'attachment';
}

export function validateAttachmentUpload(fileName: string, mimeType: string, sizeBytes: number): {
  safeName: string;
  mimeType: string;
  sizeBytes: number;
} {
  const baseMime = mimeType.split(';')[0].trim().toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(baseMime)) {
    throw new AppError(400, 'UNSUPPORTED_MEDIA_TYPE', `File type "${baseMime}" is not allowed.`);
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    throw new AppError(400, 'INVALID_FILE_SIZE', 'Uploaded file is empty.');
  }
  if (sizeBytes > MAX_ATTACHMENT_BYTES) {
    throw new AppError(413, 'FILE_TOO_LARGE', 'File exceeds the 15 MB upload limit.');
  }
  return {
    safeName: sanitizeFileName(fileName),
    mimeType: baseMime,
    sizeBytes,
  };
}

export function classifyMessageTypeFromMime(mimeType: string): 'image' | 'video' | 'audio' | 'document' {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  return 'document';
}
