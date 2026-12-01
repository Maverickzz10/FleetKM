import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';
import { shouldEnableSslForHostOrUrl } from '../src/db/index.ts';

async function createAdminPool(): Promise<Pool> {
  const connectionString =
    process.env.ADMIN_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();

  if (connectionString) {
    const useSsl = shouldEnableSslForHostOrUrl(connectionString);
    return new Pool({
      connectionString,
      ssl: useSsl
        ? { rejectUnauthorized: process.env.SQL_SSL_REJECT_UNAUTHORIZED === 'true' }
        : false,
      max: 2,
      connectionTimeoutMillis: 15000,
    });
  }

  const host = process.env.SQL_HOST?.trim();
  const database = process.env.SQL_DB_NAME?.trim();
  const user = process.env.SQL_ADMIN_USER?.trim() || process.env.SQL_USER?.trim();
  const password = process.env.SQL_ADMIN_PASSWORD ?? process.env.SQL_PASSWORD;

  if (!host || !database || !user || !password) {
    throw new Error('Set DATABASE_URL (Supabase) or SQL_HOST/SQL_DB_NAME/SQL_* credentials first.');
  }

  return new Pool({
    host,
    database,
    user,
    password,
    ssl: shouldEnableSslForHostOrUrl(host)
      ? { rejectUnauthorized: process.env.SQL_SSL_REJECT_UNAUTHORIZED === 'true' }
      : false,
    max: 2,
    connectionTimeoutMillis: 15000,
  });
}

async function ensurePrivateBucket(
  supabaseUrl: string,
  serviceRoleKey: string,
  bucketName: string,
  label: string
): Promise<void> {
  const baseUrl = supabaseUrl.replace(/\/$/, '');
  const headers = {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    'Content-Type': 'application/json',
  };

  const getRes = await fetch(`${baseUrl}/storage/v1/bucket/${encodeURIComponent(bucketName)}`, {
    headers,
  });

  if (getRes.status === 404) {
    const createRes = await fetch(`${baseUrl}/storage/v1/bucket`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: bucketName,
        name: bucketName,
        public: false,
        file_size_limit: label === 'photos' ? 5 * 1024 * 1024 : 100 * 1024 * 1024,
        allowed_mime_types:
          label === 'photos'
            ? ['image/jpeg', 'image/png', 'image/webp']
            : undefined,
      }),
    });
    if (!createRes.ok) {
      throw new Error(`Failed to create private Supabase bucket "${bucketName}" (${createRes.status}).`);
    }
    console.log(`Created private Supabase Storage bucket (${label}): ${bucketName}`);
    return;
  }

  if (!getRes.ok) {
    throw new Error(`Unable to inspect Supabase Storage bucket "${bucketName}" (${getRes.status}).`);
  }

  const bucketInfo = (await getRes.json()) as { public?: boolean };
  if (bucketInfo.public) {
    const updateRes = await fetch(`${baseUrl}/storage/v1/bucket/${encodeURIComponent(bucketName)}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        id: bucketName,
        name: bucketName,
        public: false,
      }),
    });
    if (!updateRes.ok) {
      throw new Error(
        `Supabase bucket "${bucketName}" is PUBLIC and could not be updated to private automatically.`
      );
    }
    console.log(`Updated Supabase Storage bucket "${bucketName}" to PRIVATE (public=false).`);
  } else {
    console.log(`Verified private Supabase Storage bucket (${label}): ${bucketName}`);
  }
}

async function main() {
  const pool = await createAdminPool();
  try {
    const rlsPath = path.resolve(process.cwd(), 'drizzle', '0001_enable_rls.sql');
    const sqlText = await fs.readFile(rlsPath, 'utf8');
    await pool.query(sqlText);

    const statusRes = await pool.query<{ tablename: string; rowsecurity: boolean }>(
      `SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`
    );
    console.log('RLS status by table:');
    for (const row of statusRes.rows) {
      console.log(`  - ${row.tablename}: rowsecurity=${row.rowsecurity}`);
    }
  } finally {
    await pool.end();
  }

  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const photoBucket = process.env.SUPABASE_STORAGE_BUCKET?.trim();
  const backupBucket = process.env.SUPABASE_BACKUP_BUCKET?.trim();

  if (supabaseUrl && serviceKey && photoBucket) {
    await ensurePrivateBucket(supabaseUrl, serviceKey, photoBucket, 'photos');
    if (backupBucket && backupBucket !== photoBucket) {
      await ensurePrivateBucket(supabaseUrl, serviceKey, backupBucket, 'backups');
    }
  } else {
    console.log(
      'Skipped Supabase Storage bucket check (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / SUPABASE_STORAGE_BUCKET not set).'
    );
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : 'Supabase setup failed.');
  process.exitCode = 1;
});
