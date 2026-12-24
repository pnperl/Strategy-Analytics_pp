import fs from 'node:fs';
import path from 'node:path';

export interface KeyValueStorageAdapter {
  readonly mode: 'file' | 'database';
  readonly isTemporary: boolean;
  readonly description: string;
  readonly warning: string | null;
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  readonly lastError?: string | null;
}

export const TEMP_STORAGE_WARNING =
  'Storage is temporary: paper positions and stops will be lost on restart';

function sanitizeKey(key: string): string {
  const clean = String(key || '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 128);
  if (!clean) throw new Error('Storage key must be non-empty');
  return clean;
}

/**
 * Default file-backed adapter.
 * Stores state under APP_STORAGE_DIR or ./.tradedesk-state (outside /tmp and data/).
 * Treated as temporary because container/hosting filesystems reset across redeploys.
 */
export class FileStorageAdapter implements KeyValueStorageAdapter {
  readonly mode = 'file' as const;
  readonly isTemporary = true;
  readonly description: string;
  readonly warning = TEMP_STORAGE_WARNING;
  private readonly dir: string;

  constructor(dir?: string) {
    this.dir = path.resolve(dir || process.env.APP_STORAGE_DIR || path.join(process.cwd(), '.tradedesk-state'));
    this.description = `File storage (${path.basename(this.dir)})`;
  }

  private filePath(key: string): string {
    return path.join(this.dir, `${sanitizeKey(key)}.json`);
  }

  async get<T>(key: string): Promise<T | null> {
    try {
      const fp = this.filePath(key);
      if (!fs.existsSync(fp)) return null;
      return JSON.parse(fs.readFileSync(fp, 'utf8')) as T;
    } catch {
      return null;
    }
  }

  async set<T>(key: string, value: T): Promise<void> {
    fs.mkdirSync(this.dir, { recursive: true });
    const fp = this.filePath(key);
    const tmp = `${fp}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
    fs.renameSync(tmp, fp);
  }

  async delete(key: string): Promise<void> {
    const fp = this.filePath(key);
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
  }
}

interface PgPoolLike {
  query: (text: string, values?: unknown[]) => Promise<{ rows: Array<{ value: unknown }> }>;
}

export interface DbErrorRecord {
  op: 'connect' | 'read' | 'write' | 'delete';
  key: string;
  message: string;
  at: string;
}

/**
 * Hosted PostgreSQL adapter selected when DATABASE_URL is configured.
 * Uses parameterized SQL queries against a single tradedesk_kv table.
 * Records the last read/write/delete/connect failure so the UI displays a warning.
 */
export class DatabaseStorageAdapter implements KeyValueStorageAdapter {
  readonly mode = 'database' as const;
  readonly isTemporary = false;
  readonly description = 'Hosted database (DATABASE_URL)';
  private poolPromise: Promise<PgPoolLike> | null = null;
  private readonly connectionString: string;
  private lastDbError: DbErrorRecord | null = null;

  constructor(connectionString: string) {
    this.connectionString = connectionString;
  }

  get lastError(): string | null {
    return this.lastDbError
      ? `Database ${this.lastDbError.op} failed${this.lastDbError.key ? ` (${this.lastDbError.key})` : ''}: ${this.lastDbError.message}`
      : null;
  }

  get warning(): string | null {
    return this.lastError;
  }

  private recordError(op: DbErrorRecord['op'], key: string, err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    this.lastDbError = { op, key, message: message.slice(0, 200), at: new Date().toISOString() };
    console.warn(`[TradeDesk DB] ${this.lastError}`);
  }

  private async getPool(): Promise<PgPoolLike> {
    if (!this.poolPromise) {
      this.poolPromise = (async () => {
        try {
          const pgModule = await import('pg');
          const PoolCtor = (pgModule as unknown as { Pool?: new (cfg: { connectionString: string }) => PgPoolLike; default?: { Pool: new (cfg: { connectionString: string }) => PgPoolLike } }).Pool
            || (pgModule as unknown as { default?: { Pool: new (cfg: { connectionString: string }) => PgPoolLike } }).default?.Pool;
          if (!PoolCtor) throw new Error('Unable to load Pool constructor from "pg".');
          const pool = new PoolCtor({ connectionString: this.connectionString });
          await pool.query(
            'CREATE TABLE IF NOT EXISTS tradedesk_kv (key TEXT PRIMARY KEY, value JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())'
          );
          return pool;
        } catch (err) {
          this.poolPromise = null;
          this.recordError('connect', 'init', err);
          throw err;
        }
      })();
    }
    return this.poolPromise;
  }

  async get<T>(key: string): Promise<T | null> {
    const safeKey = sanitizeKey(key);
    try {
      const pool = await this.getPool();
      const res = await pool.query('SELECT value FROM tradedesk_kv WHERE key = $1', [safeKey]);
      if (this.lastDbError?.op === 'read' && this.lastDbError.key === safeKey) {
        this.lastDbError = null;
      }
      if (!res.rows.length) return null;
      return res.rows[0].value as T;
    } catch (err) {
      this.recordError('read', safeKey, err);
      throw err;
    }
  }

  async set<T>(key: string, value: T): Promise<void> {
    const safeKey = sanitizeKey(key);
    try {
      const pool = await this.getPool();
      await pool.query(
        'INSERT INTO tradedesk_kv (key, value, updated_at) VALUES ($1, $2::jsonb, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()',
        [safeKey, JSON.stringify(value)]
      );
      if (this.lastDbError?.key === safeKey || this.lastDbError?.op === 'connect') {
        this.lastDbError = null;
      }
    } catch (err) {
      this.recordError('write', safeKey, err);
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    const safeKey = sanitizeKey(key);
    try {
      const pool = await this.getPool();
      await pool.query('DELETE FROM tradedesk_kv WHERE key = $1', [safeKey]);
      if (this.lastDbError?.op === 'delete' && this.lastDbError.key === safeKey) {
        this.lastDbError = null;
      }
    } catch (err) {
      this.recordError('delete', safeKey, err);
      throw err;
    }
  }
}

let activeAdapter: KeyValueStorageAdapter | null = null;

export function getStorageAdapter(): KeyValueStorageAdapter {
  if (!activeAdapter) {
    const dbUrl = (process.env.DATABASE_URL || '').trim();
    activeAdapter = dbUrl ? new DatabaseStorageAdapter(dbUrl) : new FileStorageAdapter();
  }
  return activeAdapter;
}

export function setStorageAdapterForTest(adapter: KeyValueStorageAdapter | null): void {
  activeAdapter = adapter;
}

export function getStorageStatus() {
  const adapter = getStorageAdapter();
  return {
    mode: adapter.mode,
    isTemporary: adapter.isTemporary,
    description: adapter.description,
    warning: adapter.warning,
    lastError: adapter.lastError ?? null,
  };
}
