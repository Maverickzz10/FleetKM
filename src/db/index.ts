import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import * as schema from './schema.ts';

export type AppDatabase = NodePgDatabase<typeof schema>;

declare global {
  var _postgresPool: Pool | undefined;
}

export function shouldEnableSslForHostOrUrl(target?: string): boolean {
  const override = process.env.SQL_SSL?.trim().toLowerCase();
  if (override === 'true' || override === 'require') return true;
  if (override === 'false' || override === 'disable') return false;

  if (!target) return false;
  const lower = target.toLowerCase();
  if (lower.includes('sslmode=disable')) return false;
  if (lower.includes('sslmode=require') || lower.includes('sslmode=verify')) return true;
  if (lower.includes('supabase.co') || lower.includes('supabase.com')) return true;
  if (
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.startsWith('/cloudsql/')
  ) {
    return false;
  }
  return target.startsWith('postgres://') || target.startsWith('postgresql://');
}

export function getRuntimePoolConfig(): PoolConfig {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (connectionString) {
    const useSsl = shouldEnableSslForHostOrUrl(connectionString);
    return {
      connectionString,
      ssl: useSsl
        ? { rejectUnauthorized: process.env.SQL_SSL_REJECT_UNAUTHORIZED === 'true' }
        : false,
      max: 10,
      connectionTimeoutMillis: 15000,
    };
  }

  const host = process.env.SQL_HOST?.trim();
  const useSsl = shouldEnableSslForHostOrUrl(host);

  return {
    host,
    port: process.env.SQL_PORT ? Number(process.env.SQL_PORT) : undefined,
    user: process.env.SQL_USER,
    password: process.env.SQL_PASSWORD,
    database: process.env.SQL_DB_NAME,
    ssl: useSsl
      ? { rejectUnauthorized: process.env.SQL_SSL_REJECT_UNAUTHORIZED === 'true' }
      : false,
    max: 10,
    connectionTimeoutMillis: 15000,
  };
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool(getRuntimePoolConfig());

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();

export const db: AppDatabase = drizzle(pool, { schema });
export { pool };
