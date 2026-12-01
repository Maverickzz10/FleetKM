import 'dotenv/config';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Pool } from 'pg';
import { shouldEnableSslForHostOrUrl } from '../src/db/index.ts';
import { createEncryptedBackup, restoreEncryptedBackup } from '../src/services/backupService.ts';
import { assertSafeTestDatabase } from '../src/test/testDb.ts';

async function main() {
  if (!process.env.NODE_ENV) {
    process.env.NODE_ENV = 'test';
  }
  const testConfig = assertSafeTestDatabase(process.env);
  const encryptionKey = process.env.BACKUP_ENCRYPTION_KEY;

  const testPool = testConfig.connectionString
    ? new Pool({
        connectionString: testConfig.connectionString,
        ssl: shouldEnableSslForHostOrUrl(testConfig.connectionString)
          ? { rejectUnauthorized: false }
          : false,
        max: 4,
      })
    : new Pool({
        host: testConfig.host,
        user: testConfig.user,
        password: testConfig.password,
        database: testConfig.database,
        max: 4,
      });

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'fleetkm-restore-test-'));
  const archiveFile = path.join(tempDir, 'verify.fleetkm.enc');
  const restorePhotoRoot = path.join(tempDir, 'restored-photos');

  try {
    const providedArchive = process.argv[2]?.trim();
    if (providedArchive) {
      const restored = await restoreEncryptedBackup({
        pool: testPool,
        encryptionKey: encryptionKey ?? '',
        archiveFile: providedArchive,
        photoRoot: restorePhotoRoot,
      });
      console.log('Non-production restore verification passed:', JSON.stringify(restored));
      return;
    }

    // Round-trip test against isolated test database using current test DB contents
    const backup = await createEncryptedBackup({
      pool: testPool,
      encryptionKey: encryptionKey ?? '',
      outputFile: archiveFile,
      sourceLabel: testConfig.database,
      uploadToSupabase: false,
    });

    const restored = await restoreEncryptedBackup({
      pool: testPool,
      encryptionKey: encryptionKey ?? '',
      archiveFile,
      photoRoot: restorePhotoRoot,
    });

    console.log(
      'Encrypted backup + non-production restore test passed:',
      JSON.stringify({ backupCounts: backup.counts, restored })
    );
  } finally {
    await testPool.end();
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Restore verification failed.');
  process.exitCode = 1;
});
