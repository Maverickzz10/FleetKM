import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import type { AppDatabase } from '../db/index.ts';
import { createApp } from '../server/app.ts';
import { clearRateLimitStores } from '../server/middleware/rateLimit.ts';
import { seedAdminFromEnv } from '../services/authService.ts';
import { createEncryptedBackup, restoreEncryptedBackup } from '../services/backupService.ts';
import { createIsolatedTestDb } from './testDb.ts';

const hasIsolatedTestDb = Boolean(
  process.env.TEST_SQL_DB_NAME?.trim() || process.env.TEST_DATABASE_URL?.trim()
);

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

describe.skipIf(!hasIsolatedTestDb)('Step 8 Security Hardening & Encrypted Backup Restore (Isolated Test DB)', () => {
  let db: AppDatabase;
  let pool: Pool;
  let reset: () => Promise<void>;
  let server: http.Server;
  let baseUrl: string;
  let tempRoot: string;

  beforeAll(async () => {
    const conn = await createIsolatedTestDb();
    db = conn.db;
    pool = conn.pool;
    reset = conn.reset;
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'fleetkm-step8-sec-'));

    const app = createApp(db, {
      photoRoot: tempRoot,
      verifyFirebaseIdToken: async (idToken: string) => {
        if (idToken === 'unverified-token') {
          return { uid: 'fb_unverified_1', email: 'driver1@fleet.test', emailVerified: false };
        }
        return { uid: 'fb_verified_1', email: 'driver1@fleet.test', emailVerified: true };
      },
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  beforeEach(async () => {
    clearRateLimitStores();
    await reset();
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
    await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  });

  async function requestJson(
    reqPath: string,
    options: { method?: string; body?: unknown; rawBody?: string; token?: string } = {}
  ) {
    const headers: Record<string, string> = {};
    if (options.body !== undefined || options.rawBody !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (options.token) headers.Authorization = `Bearer ${options.token}`;

    const res = await fetch(`${baseUrl}${reqPath}`, {
      method: options.method ?? 'GET',
      headers,
      body:
        options.rawBody !== undefined
          ? options.rawBody
          : options.body !== undefined
            ? JSON.stringify(options.body)
            : undefined,
    });
    const data = await res.json();
    return { status: res.status, headers: res.headers, data };
  }

  async function uploadPhotoAs(token: string): Promise<string> {
    const signRes = await requestJson('/api/photos/upload-url', {
      method: 'POST',
      token,
      body: { contentType: 'image/png' },
    });
    expect(signRes.status).toBe(200);
    const putRes = await fetch(`${baseUrl}${signRes.data.uploadUrl}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: VALID_PNG,
    });
    expect(putRes.status).toBe(200);
    return signRes.data.photoPath as string;
  }

  it('sets security headers, returns 400 on malformed JSON, and rate-limits excessive login attempts', async () => {
    const badJson = await requestJson('/api/auth/login', {
      method: 'POST',
      rawBody: '{"username":',
    });
    expect(badJson.status).toBe(400);
    expect(badJson.data.code).toBe('VALIDATION_ERROR');
    expect(badJson.headers.get('x-content-type-options')).toBe('nosniff');
    expect(badJson.headers.get('x-powered-by')).toBeNull();

    // 12 failed attempts allowed, 13th returns 429 RATE_LIMITED
    for (let i = 0; i < 12; i += 1) {
      const attempt = await requestJson('/api/auth/login', {
        method: 'POST',
        body: { username: 'brute_user', password: 'WrongPassword!' },
      });
      expect(attempt.status).toBe(401);
    }

    const throttled = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { username: 'brute_user', password: 'WrongPassword!' },
    });
    expect(throttled.status).toBe(429);
    expect(throttled.data.code).toBe('RATE_LIMITED');
    expect(Number(throttled.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
  });

  it('blocks unverified Firebase emails, cross-driver photo spoofing, and admin deletion via driver endpoint', async () => {
    await seedAdminFromEnv(db, {
      username: 'fleet_admin',
      password: 'AdminPassword123',
      name: 'Fleet Owner',
    });

    const adminLogin = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { username: 'fleet_admin', password: 'AdminPassword123' },
    });
    const adminToken = adminLogin.data.token as string;
    const adminId = adminLogin.data.user.id as number;

    // Driver endpoint must refuse to delete an ADMIN user
    const deleteAdminAttempt = await requestJson(`/api/admin/drivers/${adminId}`, {
      method: 'DELETE',
      token: adminToken,
    });
    expect(deleteAdminAttempt.status).toBe(404);

    // Create vehicle and two drivers
    const vRes = await requestJson('/api/admin/vehicles', {
      method: 'POST',
      token: adminToken,
      body: {
        registrationNumber: 'MH12SEC001',
        name: 'Security Test Car',
        brand: 'Maruti',
        model: 'Swift',
        vehicleType: 'Hatchback',
        fuelType: 'Petrol',
        currentKm: 10000,
      },
    });
    const vehicleId = vRes.data.vehicle.id as number;

    const d1Create = await requestJson('/api/admin/drivers', {
      method: 'POST',
      token: adminToken,
      body: { username: 'driver1@fleet.test', name: 'Driver One', password: 'Password123' },
    });
    expect(d1Create.status).toBe(201);
    const d2Create = await requestJson('/api/admin/drivers', {
      method: 'POST',
      token: adminToken,
      body: { username: 'driver2', name: 'Driver Two', password: 'Password123' },
    });
    expect(d2Create.status).toBe(201);

    // Unverified Google/Firebase email cannot link to driver1@fleet.test
    const unverifiedFb = await requestJson('/api/auth/firebase', {
      method: 'POST',
      body: { idToken: 'unverified-token' },
    });
    expect(unverifiedFb.status).toBe(403);

    const d1Login = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { username: 'driver1@fleet.test', password: 'Password123' },
    });
    const d2Login = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { username: 'driver2', password: 'Password123' },
    });
    const d1Token = d1Login.data.token as string;
    const d2Token = d2Login.data.token as string;

    // Driver 1 starts trip and uploads a private photo
    const startRes = await requestJson('/api/trips/start', {
      method: 'POST',
      token: d1Token,
      body: { vehicleId, startKm: 10000, purpose: 'Morning route' },
    });
    expect(startRes.status).toBe(201);
    const tripId = startRes.data.trip.id as number;
    const d1PhotoPath = await uploadPhotoAs(d1Token);

    // Driver 2 cannot attach Driver 1's photoPath on takeover
    const spoofedTakeover = await requestJson(`/api/trips/${tripId}/takeover`, {
      method: 'POST',
      token: d2Token,
      body: {
        readingKm: 10080,
        purpose: 'Afternoon route',
        photoPath: d1PhotoPath,
      },
    });
    expect(spoofedTakeover.status).toBe(403);

    // Driver 2 uploads their own photo and succeeds
    const d2PhotoPath = await uploadPhotoAs(d2Token);
    const validTakeover = await requestJson(`/api/trips/${tripId}/takeover`, {
      method: 'POST',
      token: d2Token,
      body: {
        readingKm: 10080,
        purpose: 'Afternoon route',
        photoPath: d2PhotoPath,
      },
    });
    expect(validTakeover.status).toBe(201);

    // Driver 1 cannot attach Driver 2's photoPath on a correction request
    const spoofedCorrection = await requestJson(`/api/trips/${tripId}/correction-requests`, {
      method: 'POST',
      token: d1Token,
      body: {
        requestedEndKm: 10060,
        photoPath: d2PhotoPath,
      },
    });
    expect(spoofedCorrection.status).toBe(403);
  });

  it('creates an encrypted backup (DB + photos) and verifies clean restore into the isolated non-production DB', async () => {
    await seedAdminFromEnv(db, {
      username: 'backup_admin',
      password: 'AdminPassword123',
      name: 'Backup Owner',
    });
    const adminLogin = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { username: 'backup_admin', password: 'AdminPassword123' },
    });
    const adminToken = adminLogin.data.token as string;

    const vRes = await requestJson('/api/admin/vehicles', {
      method: 'POST',
      token: adminToken,
      body: {
        registrationNumber: 'KA01BAK999',
        name: 'Backup Van',
        brand: 'Tata',
        model: 'Ace',
        vehicleType: 'Van',
        fuelType: 'Diesel',
        currentKm: 5000,
      },
    });
    const vehicleId = vRes.data.vehicle.id as number;

    await requestJson('/api/admin/drivers', {
      method: 'POST',
      token: adminToken,
      body: { username: 'b_driver1', name: 'Driver A', password: 'Password123' },
    });
    await requestJson('/api/admin/drivers', {
      method: 'POST',
      token: adminToken,
      body: { username: 'b_driver2', name: 'Driver B', password: 'Password123' },
    });

    const d1Login = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { username: 'b_driver1', password: 'Password123' },
    });
    const d2Login = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { username: 'b_driver2', password: 'Password123' },
    });

    const startRes = await requestJson('/api/trips/start', {
      method: 'POST',
      token: d1Login.data.token as string,
      body: { vehicleId, startKm: 5000, purpose: 'Warehouse drop' },
    });
    const d2Photo = await uploadPhotoAs(d2Login.data.token as string);
    await requestJson(`/api/trips/${startRes.data.trip.id}/takeover`, {
      method: 'POST',
      token: d2Login.data.token as string,
      body: { readingKm: 5075, purpose: 'Return leg', photoPath: d2Photo },
    });

    const encryptionKey = crypto.randomBytes(24).toString('hex');
    const archivePath = path.join(tempRoot, 'test-backup.fleetkm.enc');
    const restorePhotoRoot = path.join(tempRoot, 'restored-photos');

    const backupSummary = await createEncryptedBackup({
      pool,
      encryptionKey,
      outputFile: archivePath,
      sourceLabel: 'isolated-test-db',
      photoRoot: tempRoot,
      uploadToSupabase: false,
    });

    expect(backupSummary.counts.users).toBe(3);
    expect(backupSummary.counts.vehicles).toBe(1);
    expect(backupSummary.counts.trips).toBe(2);
    expect(backupSummary.counts.photos).toBe(1);

    // Wipe DB before restore to prove restore reconstructs everything cleanly
    await reset();
    const afterWipe = await pool.query('SELECT COUNT(*)::int AS cnt FROM trips');
    expect(afterWipe.rows[0].cnt).toBe(0);

    const restoreSummary = await restoreEncryptedBackup({
      pool,
      encryptionKey,
      archiveFile: archivePath,
      photoRoot: restorePhotoRoot,
    });

    expect(restoreSummary.counts).toEqual(backupSummary.counts);
    expect(restoreSummary.restoredPhotoFiles).toBe(1);

    const restoredPhotoBytes = await fs.readFile(path.join(restorePhotoRoot, d2Photo));
    expect(restoredPhotoBytes.equals(VALID_PNG)).toBe(true);

    const afterRestoreTrips = await pool.query('SELECT COUNT(*)::int AS cnt FROM trips');
    expect(afterRestoreTrips.rows[0].cnt).toBe(2);
  });
});
