import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../db/schema.ts';
import type { AppDatabase } from '../db/index.ts';

export interface TestDbConfig {
  host: string;
  user: string;
  password: string;
  database: string;
}

export function assertSafeTestDatabase(env: NodeJS.ProcessEnv = process.env): TestDbConfig {
  if (env.NODE_ENV !== 'test') {
    throw new Error('Refusing to run database tests outside NODE_ENV=test.');
  }

  const testDbName = env.TEST_SQL_DB_NAME?.trim();
  const appDbName = env.SQL_DB_NAME?.trim();

  if (!testDbName) {
    throw new Error(
      'Refusing to run database tests: TEST_SQL_DB_NAME is not set. Automated tests never run against development or production databases.'
    );
  }

  if (appDbName && testDbName === appDbName) {
    throw new Error(
      `Refusing to run database tests: TEST_SQL_DB_NAME ("${testDbName}") matches SQL_DB_NAME. Use a dedicated test database.`
    );
  }

  if (!testDbName.toLowerCase().includes('test')) {
    throw new Error(
      `Refusing to run database tests: TEST_SQL_DB_NAME ("${testDbName}") must contain "test" to guard against targeting a non-test database.`
    );
  }

  const host = env.TEST_SQL_HOST?.trim() || env.SQL_HOST?.trim();
  const user = env.TEST_SQL_USER?.trim() || env.SQL_USER?.trim();
  const password = env.TEST_SQL_PASSWORD ?? env.SQL_PASSWORD;

  if (!host || !user || !password) {
    throw new Error(
      'Refusing to run database tests: TEST_SQL_HOST, TEST_SQL_USER, and TEST_SQL_PASSWORD must be configured.'
    );
  }

  return {
    host,
    user,
    password,
    database: testDbName,
  };
}

export async function createIsolatedTestDb(): Promise<{
  db: AppDatabase;
  pool: Pool;
  reset: () => Promise<void>;
}> {
  const config = assertSafeTestDatabase(process.env);
  const pool = new Pool({
    host: config.host,
    user: config.user,
    password: config.password,
    database: config.database,
    max: 5,
    connectionTimeoutMillis: 10000,
  });

  const db = drizzle(pool, { schema });

  const reset = async () => {
    await pool.query(
      'TRUNCATE TABLE audit_logs, correction_requests, trips, vehicles, sessions, users, settings RESTART IDENTITY CASCADE'
    );
  };

  return { db, pool, reset };
}
