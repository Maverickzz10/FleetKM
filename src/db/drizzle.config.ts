import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const adminConnectionUrl =
  process.env.ADMIN_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();

function buildDbCredentials() {
  if (adminConnectionUrl) {
    const isLocal =
      adminConnectionUrl.includes('localhost') ||
      adminConnectionUrl.includes('127.0.0.1') ||
      adminConnectionUrl.includes('sslmode=disable');

    return {
      url: adminConnectionUrl,
      ssl: isLocal
        ? false
        : ({
            rejectUnauthorized: process.env.SQL_SSL_REJECT_UNAUTHORIZED === 'true',
          } as const),
    };
  }

  const sqlHost = process.env.SQL_HOST;
  const sqlDbName = process.env.SQL_DB_NAME;
  const user = process.env.SQL_ADMIN_USER || process.env.SQL_USER;
  const password = process.env.SQL_ADMIN_PASSWORD || process.env.SQL_PASSWORD;

  if (!sqlHost) {
    throw new Error('Set DATABASE_URL (Supabase) or SQL_HOST (Cloud SQL) in environment variables.');
  }
  if (!sqlDbName) {
    throw new Error('SQL_DB_NAME must be set in environment variables.');
  }
  if (!user) {
    throw new Error('SQL_ADMIN_USER or SQL_USER must be set in environment variables.');
  }
  if (!password) {
    throw new Error('SQL_ADMIN_PASSWORD or SQL_PASSWORD must be set in environment variables.');
  }

  return {
    host: sqlHost,
    user,
    password,
    database: sqlDbName,
    ssl: false as const,
  };
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: buildDbCredentials(),
  verbose: true,
});
