import { generateId } from './crypto';

export class AppError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function createRequestId(): string {
  return generateId('req');
}

export interface DiagnosticRecord {
  requestId: string;
  route: string;
  method: string;
  category: string;
  status: number;
  durationMs: number;
  message: string;
}

const recentDiagnostics: DiagnosticRecord[] = [];

export function recordDiagnostic(entry: DiagnosticRecord): void {
  recentDiagnostics.unshift(entry);
  if (recentDiagnostics.length > 50) {
    recentDiagnostics.length = 50;
  }
}

export function getRecentDiagnostics(): DiagnosticRecord[] {
  return [...recentDiagnostics];
}

export function classifyError(err: unknown): { status: number; code: string; message: string; category: string } {
  if (err instanceof AppError) {
    return {
      status: err.status,
      code: err.code,
      message: err.message,
      category: err.status >= 500 ? 'server_error' : 'client_error',
    };
  }
  const msg = err instanceof Error ? err.message : 'Unexpected server error';
  if (msg.includes('SQLITE_FULL') || msg.includes('D1_ERROR') || msg.includes('quota')) {
    return {
      status: 503,
      code: 'DATABASE_QUOTA_OR_UNAVAILABLE',
      message: 'Database service temporarily unavailable.',
      category: 'database_error',
    };
  }
  if (msg.includes('UNIQUE constraint failed')) {
    return {
      status: 409,
      code: 'CONFLICT',
      message: 'A conflicting record already exists.',
      category: 'database_constraint',
    };
  }
  return {
    status: 500,
    code: 'INTERNAL_ERROR',
    message: 'An unexpected error occurred.',
    category: 'unhandled_exception',
  };
}
