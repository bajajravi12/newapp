import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import type { BoundStatement, D1LikeDatabase } from './types';

export type { BoundStatement, D1LikeDatabase };

interface InternalBound {
  sql: string;
  params: unknown[];
}

export class LocalSqliteD1Adapter implements D1LikeDatabase {
  public readonly raw: DatabaseSync;
  private readonly boundMap = new WeakMap<object, InternalBound>();

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      const dir = path.dirname(dbPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
    this.raw = new DatabaseSync(dbPath);
    this.raw.exec('PRAGMA journal_mode = WAL;');
    this.raw.exec('PRAGMA foreign_keys = ON;');
    this.raw.exec('PRAGMA busy_timeout = 5000;');
  }

  private normalizeParams(params: unknown[]): Array<string | number | bigint | Uint8Array | null> {
    return params.map((p) => {
      if (p === undefined) return null;
      if (typeof p === 'boolean') return p ? 1 : 0;
      if (p === null || typeof p === 'string' || typeof p === 'number' || typeof p === 'bigint' || p instanceof Uint8Array) {
        return p;
      }
      return JSON.stringify(p);
    });
  }

  private makeStatement(sql: string, params: unknown[]): BoundStatement {
    const self = this;
    const stmtObj: BoundStatement = {
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const stmt = self.raw.prepare(sql);
        const row = stmt.get(...self.normalizeParams(params)) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (colName) {
          return (row[colName] as T) ?? null;
        }
        return row as T;
      },
      async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
        const stmt = self.raw.prepare(sql);
        const rows = stmt.all(...self.normalizeParams(params)) as T[];
        return { results: rows };
      },
      async run() {
        const stmt = self.raw.prepare(sql);
        const info = stmt.run(...self.normalizeParams(params));
        return {
          success: true,
          meta: {
            changes: Number(info.changes ?? 0),
            last_row_id: info.lastInsertRowid ?? 0,
            rows_read: 0,
            rows_written: Number(info.changes ?? 0),
          },
        };
      },
    };
    this.boundMap.set(stmtObj, { sql, params });
    return stmtObj;
  }

  prepare(sql: string) {
    const self = this;
    const base = this.makeStatement(sql, []);
    return {
      bind(...params: unknown[]) {
        return self.makeStatement(sql, params);
      },
      first: base.first,
      all: base.all,
      run: base.run,
    };
  }

  async batch<T = unknown>(statements: BoundStatement[]): Promise<Array<{ success: boolean; results?: T[] }>> {
    this.raw.exec('BEGIN IMMEDIATE;');
    try {
      const results: Array<{ success: boolean; results?: T[] }> = [];
      for (const st of statements) {
        const meta = this.boundMap.get(st);
        if (!meta) {
          throw new Error('Invalid statement passed to batch()');
        }
        const compiled = this.raw.prepare(meta.sql);
        const trimmed = meta.sql.trimStart().toUpperCase();
        if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA') || trimmed.includes('RETURNING')) {
          const rows = compiled.all(...this.normalizeParams(meta.params)) as T[];
          results.push({ success: true, results: rows });
        } else {
          compiled.run(...this.normalizeParams(meta.params));
          results.push({ success: true, results: [] });
        }
      }
      this.raw.exec('COMMIT;');
      return results;
    } catch (err) {
      this.raw.exec('ROLLBACK;');
      throw err;
    }
  }

  async exec(sql: string): Promise<void> {
    this.raw.exec(sql);
  }

  close() {
    this.raw.close();
  }
}

export function createLocalDatabase(dbPath?: string): LocalSqliteD1Adapter {
  const resolved = dbPath ?? path.resolve(process.cwd(), 'data', 'aarvi.db');
  return new LocalSqliteD1Adapter(resolved);
}
