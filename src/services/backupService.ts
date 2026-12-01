import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import type { Pool } from 'pg';
import {
  isUsingSupabaseStorage,
  isValidPhotoPath,
  readStoredPhotoForAuthorizedUser,
} from './photoStorageService.ts';

const ENVELOPE_MAGIC = Buffer.from('FLEETKM1', 'ascii');
const SALT_BYTES = 16;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const MIN_KEY_LENGTH = 16;

export interface BackupPhotoEntry {
  path: string;
  sha256: string;
  base64: string;
}

export interface BackupPayload {
  version: 1;
  createdAt: string;
  sourceLabel: string;
  tables: {
    settings: Array<Record<string, unknown>>;
    users: Array<Record<string, unknown>>;
    vehicles: Array<Record<string, unknown>>;
    trips: Array<Record<string, unknown>>;
    correction_requests: Array<Record<string, unknown>>;
    audit_logs: Array<Record<string, unknown>>;
  };
  photos: BackupPhotoEntry[];
}

export interface BackupSummary {
  archivePath: string;
  bytes: number;
  counts: {
    settings: number;
    users: number;
    vehicles: number;
    trips: number;
    correction_requests: number;
    audit_logs: number;
    photos: number;
  };
  uploadedToSupabaseBucket?: string;
}

export interface RestoreSummary {
  counts: BackupSummary['counts'];
  restoredPhotoFiles: number;
}

export function assertValidEncryptionKey(key: string | undefined): string {
  const trimmed = key?.trim() ?? '';
  if (trimmed.length < MIN_KEY_LENGTH) {
    throw new Error(
      `BACKUP_ENCRYPTION_KEY must be set and at least ${MIN_KEY_LENGTH} characters long.`
    );
  }
  return trimmed;
}

export function encryptBackupPayload(payload: BackupPayload, encryptionKey: string): Buffer {
  const secret = assertValidEncryptionKey(encryptionKey);
  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
  const salt = crypto.randomBytes(SALT_BYTES);
  const iv = crypto.randomBytes(IV_BYTES);
  const derivedKey = crypto.scryptSync(secret, salt, 32);

  const cipher = crypto.createCipheriv('aes-256-gcm', derivedKey, iv);
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return Buffer.concat([ENVELOPE_MAGIC, salt, iv, authTag, encrypted]);
}

export function decryptBackupPayload(envelope: Buffer, encryptionKey: string): BackupPayload {
  const secret = assertValidEncryptionKey(encryptionKey);
  const headerSize = ENVELOPE_MAGIC.length + SALT_BYTES + IV_BYTES + AUTH_TAG_BYTES;
  if (envelope.length <= headerSize) {
    throw new Error('Encrypted backup file is corrupted or truncated.');
  }
  if (!envelope.subarray(0, ENVELOPE_MAGIC.length).equals(ENVELOPE_MAGIC)) {
    throw new Error('Invalid backup archive header.');
  }

  let offset = ENVELOPE_MAGIC.length;
  const salt = envelope.subarray(offset, offset + SALT_BYTES);
  offset += SALT_BYTES;
  const iv = envelope.subarray(offset, offset + IV_BYTES);
  offset += IV_BYTES;
  const authTag = envelope.subarray(offset, offset + AUTH_TAG_BYTES);
  offset += AUTH_TAG_BYTES;
  const ciphertext = envelope.subarray(offset);

  const derivedKey = crypto.scryptSync(secret, salt, 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', derivedKey, iv);
  decipher.setAuthTag(authTag);

  const compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const jsonText = zlib.gunzipSync(compressed).toString('utf8');
  const parsed = JSON.parse(jsonText) as BackupPayload;

  if (!parsed || parsed.version !== 1 || !parsed.tables) {
    throw new Error('Unsupported backup payload format.');
  }

  return parsed;
}

async function listLocalPhotoPaths(photoRoot?: string): Promise<string[]> {
  const root = path.resolve(
    photoRoot ?? process.env.PHOTO_ROOT?.trim() ?? path.join(process.cwd(), 'storage', 'private-photos')
  );
  const odometerDir = path.join(root, 'odometer');
  const found: string[] = [];

  async function walk(currentDir: string) {
    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        const rel = path.relative(root, fullPath).split(path.sep).join('/');
        if (isValidPhotoPath(rel)) {
          found.push(rel);
        }
      }
    }
  }

  await walk(odometerDir);
  return found;
}

export async function createEncryptedBackup(options: {
  pool: Pool;
  encryptionKey: string;
  outputFile: string;
  sourceLabel?: string;
  photoRoot?: string;
  uploadToSupabase?: boolean;
}): Promise<BackupSummary> {
  const [settingsRes, usersRes, vehiclesRes, tripsRes, correctionsRes, auditRes] =
    await Promise.all([
      options.pool.query('SELECT * FROM settings ORDER BY id ASC'),
      options.pool.query('SELECT * FROM users ORDER BY id ASC'),
      options.pool.query('SELECT * FROM vehicles ORDER BY id ASC'),
      options.pool.query('SELECT * FROM trips ORDER BY id ASC'),
      options.pool.query('SELECT * FROM correction_requests ORDER BY id ASC'),
      options.pool.query('SELECT * FROM audit_logs ORDER BY id ASC'),
    ]);

  const photoPathSet = new Set<string>();
  for (const row of tripsRes.rows as Array<{
    takeover_photo_path?: string | null;
    closure_photo_path?: string | null;
  }>) {
    if (row.takeover_photo_path && isValidPhotoPath(row.takeover_photo_path)) {
      photoPathSet.add(row.takeover_photo_path);
    }
    if (row.closure_photo_path && isValidPhotoPath(row.closure_photo_path)) {
      photoPathSet.add(row.closure_photo_path);
    }
  }
  for (const row of correctionsRes.rows as Array<{ photo_path?: string | null }>) {
    if (row.photo_path && isValidPhotoPath(row.photo_path)) {
      photoPathSet.add(row.photo_path);
    }
  }

  if (!isUsingSupabaseStorage()) {
    const localPaths = await listLocalPhotoPaths(options.photoRoot);
    for (const p of localPaths) {
      photoPathSet.add(p);
    }
  }

  const photos: BackupPhotoEntry[] = [];
  for (const photoPath of Array.from(photoPathSet).sort()) {
    try {
      const { buffer } = await readStoredPhotoForAuthorizedUser(photoPath, options.photoRoot);
      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
      photos.push({
        path: photoPath,
        sha256,
        base64: buffer.toString('base64'),
      });
    } catch {
      // Skip missing unreferenced files, but fail if a referenced file cannot be read
      const referencedByRecord =
        (tripsRes.rows as Array<{ takeover_photo_path?: string; closure_photo_path?: string }>).some(
          (t) => t.takeover_photo_path === photoPath || t.closure_photo_path === photoPath
        ) ||
        (correctionsRes.rows as Array<{ photo_path?: string }>).some(
          (c) => c.photo_path === photoPath
        );
      if (referencedByRecord) {
        throw new Error(`Referenced odometer photo is missing from private storage: ${photoPath}`);
      }
    }
  }

  const payload: BackupPayload = {
    version: 1,
    createdAt: new Date().toISOString(),
    sourceLabel: options.sourceLabel ?? 'fleetkm',
    tables: {
      settings: settingsRes.rows,
      users: usersRes.rows,
      vehicles: vehiclesRes.rows,
      trips: tripsRes.rows,
      correction_requests: correctionsRes.rows,
      audit_logs: auditRes.rows,
    },
    photos,
  };

  const encryptedBuffer = encryptBackupPayload(payload, options.encryptionKey);
  const resolvedOut = path.resolve(options.outputFile);
  await fs.mkdir(path.dirname(resolvedOut), { recursive: true });
  await fs.writeFile(resolvedOut, encryptedBuffer, { mode: 0o600 });

  let uploadedToSupabaseBucket: string | undefined;
  if (options.uploadToSupabase) {
    const supabaseUrl = process.env.SUPABASE_URL?.trim().replace(/\/$/, '');
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    const backupBucket = process.env.SUPABASE_BACKUP_BUCKET?.trim();

    if (supabaseUrl && serviceRoleKey && backupBucket) {
      const objectName = `db-backups/${path.basename(resolvedOut)}`;
      const uploadRes = await fetch(
        `${supabaseUrl}/storage/v1/object/${encodeURIComponent(backupBucket)}/${objectName}`,
        {
          method: 'POST',
          headers: {
            apikey: serviceRoleKey,
            Authorization: `Bearer ${serviceRoleKey}`,
            'Content-Type': 'application/octet-stream',
            'x-upsert': 'true',
          },
          body: new Uint8Array(encryptedBuffer),
        }
      );
      if (!uploadRes.ok) {
        throw new Error(
          `Created local encrypted backup, but upload to Supabase bucket "${backupBucket}" failed (${uploadRes.status}).`
        );
      }
      uploadedToSupabaseBucket = `${backupBucket}/${objectName}`;
    }
  }

  return {
    archivePath: resolvedOut,
    bytes: encryptedBuffer.length,
    counts: {
      settings: payload.tables.settings.length,
      users: payload.tables.users.length,
      vehicles: payload.tables.vehicles.length,
      trips: payload.tables.trips.length,
      correction_requests: payload.tables.correction_requests.length,
      audit_logs: payload.tables.audit_logs.length,
      photos: payload.photos.length,
    },
    uploadedToSupabaseBucket,
  };
}

async function insertRowsPreserveColumns(
  client: { query: Pool['query'] },
  tableName: string,
  rows: Array<Record<string, unknown>>,
  hasSerialId: boolean
): Promise<void> {
  if (rows.length === 0) return;

  const columns = Object.keys(rows[0]);
  const colList = columns.map((c) => `"${c.replace(/"/g, '')}"`).join(', ');

  for (const row of rows) {
    const placeholders = columns.map((_, idx) => `$${idx + 1}`).join(', ');
    const values = columns.map((c) => {
      const val = row[c];
      if (val !== null && typeof val === 'object' && !(val instanceof Date)) {
        return JSON.stringify(val);
      }
      return val;
    });
    await client.query(`INSERT INTO "${tableName}" (${colList}) VALUES (${placeholders})`, values);
  }

  if (hasSerialId) {
    await client.query(
      `SELECT setval(pg_get_serial_sequence($1, 'id'), COALESCE((SELECT MAX(id) FROM "${tableName}"), 1), EXISTS(SELECT 1 FROM "${tableName}"))`,
      [tableName]
    );
  }
}

export async function restoreEncryptedBackup(options: {
  pool: Pool;
  encryptionKey: string;
  archiveFile: string;
  photoRoot: string;
}): Promise<RestoreSummary> {
  const envelope = await fs.readFile(path.resolve(options.archiveFile));
  const payload = decryptBackupPayload(envelope, options.encryptionKey);

  const client = await options.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'TRUNCATE TABLE audit_logs, correction_requests, trips, vehicles, sessions, users, settings RESTART IDENTITY CASCADE'
    );

    await insertRowsPreserveColumns(client, 'settings', payload.tables.settings, false);
    await insertRowsPreserveColumns(client, 'users', payload.tables.users, true);
    await insertRowsPreserveColumns(client, 'vehicles', payload.tables.vehicles, true);
    await insertRowsPreserveColumns(client, 'trips', payload.tables.trips, true);
    await insertRowsPreserveColumns(
      client,
      'correction_requests',
      payload.tables.correction_requests,
      true
    );
    await insertRowsPreserveColumns(client, 'audit_logs', payload.tables.audit_logs, true);

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  const rootDir = path.resolve(options.photoRoot);
  let restoredPhotoFiles = 0;
  for (const photo of payload.photos) {
    if (!isValidPhotoPath(photo.path)) {
      throw new Error(`Unsafe photo path inside backup archive: ${photo.path}`);
    }
    const buf = Buffer.from(photo.base64, 'base64');
    const actualHash = crypto.createHash('sha256').update(buf).digest('hex');
    if (actualHash !== photo.sha256) {
      throw new Error(`Checksum mismatch restoring odometer photo: ${photo.path}`);
    }
    const targetFile = path.resolve(rootDir, photo.path);
    if (!targetFile.startsWith(rootDir + path.sep)) {
      throw new Error(`Confined path check failed for photo: ${photo.path}`);
    }
    await fs.mkdir(path.dirname(targetFile), { recursive: true });
    await fs.writeFile(targetFile, buf, { mode: 0o600 });
    restoredPhotoFiles += 1;
  }

  return {
    counts: {
      settings: payload.tables.settings.length,
      users: payload.tables.users.length,
      vehicles: payload.tables.vehicles.length,
      trips: payload.tables.trips.length,
      correction_requests: payload.tables.correction_requests.length,
      audit_logs: payload.tables.audit_logs.length,
      photos: payload.photos.length,
    },
    restoredPhotoFiles,
  };
}
