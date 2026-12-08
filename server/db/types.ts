export interface BoundStatement {
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{
    success: boolean;
    meta: { changes: number; last_row_id: number | bigint; rows_read: number; rows_written: number };
  }>;
}

export interface D1LikeDatabase {
  prepare(sql: string): {
    bind(...params: unknown[]): BoundStatement;
    first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
    all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
    run(): Promise<{
      success: boolean;
      meta: { changes: number; last_row_id: number | bigint; rows_read: number; rows_written: number };
    }>;
  };
  batch<T = unknown>(statements: BoundStatement[]): Promise<Array<{ success: boolean; results?: T[] }>>;
  exec(sql: string): Promise<void>;
}
