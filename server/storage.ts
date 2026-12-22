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

/**
 * Hosted PostgreSQL adapter selected when DATABASE_URL is configured.
 * Uses parameterized SQL queries against a single tradedesk_kv table.
 * Dynamically imports "pg" so file-default mode requires no extra dependency.
 */
export class DatabaseStorageAdapter implements KeyValueStorageAdapter {
  readonly mode = 'database' as const;
  readonly isTemporary = false;
  readonly description = 'Hosted database (DATABASE_URL)';
  readonly warning = null;
  private poolPromise: Promise<PgPoolLike> | null = null;
  private readonly connectionString: string;

  constructor(connectionString: string) {
    this.connectionString = connectionString;
  }

  private async getPool(): Promise<PgPoolLike> {
    if (!this.poolPromise) {
      this.poolPromise = (async () => {
        const pgModule = (await import('pg' as string).catch(() => {
          throw new Error(
            'DATABASE_URL is set, but the "pg" package is not installed. Run "npm install pg" to enable hosted database storage.'
          );
        })) as { Pool?: new (cfg: { connectionString: string }) => PgPoolLike; default?: { Pool: new (cfg: { connectionString: string }) => PgPoolLike } };
        const PoolCtor = pgModule.Pool || pgModule.default?.Pool;
        if (!PoolCtor) throw new Error('Unable to load Pool constructor from "pg".');
        const pool = new PoolCtor({ connectionString: this.connectionString });
        await pool.query(
          'CREATE TABLE IF NOT EXISTS tradedesk_kv (key TEXT PRIMARY KEY, value JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())'
        );
        return pool;
      })();
    }
    return this.poolPromise;
  }

  async get<T>(key: string): Promise<T | null> {
    const pool = await this.getPool();
    const res = await pool.query('SELECT value FROM tradedesk_kv WHERE key = $1', [sanitizeKey(key)]);
    if (!res.rows.length) return null;
    return res.rows[0].value as T;
  }

  async set<T>(key: string, value: T): Promise<void> {
    const pool = await this.getPool();
    await pool.query(
      'INSERT INTO tradedesk_kv (key, value, updated_at) VALUES ($1, $2::jsonb, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()',
      [sanitizeKey(key), JSON.stringify(value)]
    );
  }

  async delete(key: string): Promise<void> {
    const pool = await this.getPool();
    await pool.query('DELETE FROM tradedesk_kv WHERE key = $1', [sanitizeKey(key)]);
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
  };
}
