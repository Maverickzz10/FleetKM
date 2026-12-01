import 'dotenv/config';
import path from 'node:path';
import { pool } from '../src/db/index.ts';
import { createEncryptedBackup } from '../src/services/backupService.ts';

async function main() {
  const encryptionKey = process.env.BACKUP_ENCRYPTION_KEY;
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outArg = process.argv[2]?.trim();
  const outputFile =
    outArg || path.resolve(process.cwd(), 'backups', `fleetkm-${timestamp}.fleetkm.enc`);

  const summary = await createEncryptedBackup({
    pool,
    encryptionKey: encryptionKey ?? '',
    outputFile,
    sourceLabel: process.env.DATABASE_URL ? 'supabase' : process.env.SQL_DB_NAME || 'cloudsql',
    uploadToSupabase: true,
  });

  console.log('Encrypted backup completed:', JSON.stringify(summary, null, 2));
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : 'Backup failed.');
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
