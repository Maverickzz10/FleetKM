import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { kolkataEndOfDayUtc, kolkataStartOfDayUtc } from '../lib/dateTime.ts';
import { shouldEnableSslForHostOrUrl } from '../db/index.ts';
import { sanitizeAuditValue } from '../services/auditService.ts';
import { decryptBackupPayload, encryptBackupPayload } from '../services/backupService.ts';
import { hashPassword, hashSessionToken, verifyPassword } from '../services/password.ts';
import {
  assertPhotoOwnedByActor,
  createSignedPhotoUploadUrl,
  readStoredPhotoForAuthorizedUser,
  saveSignedPhotoUpload,
  verifyStoredPhotoExists,
} from '../services/photoStorageService.ts';
import {
  generateVehicleQrCode,
  normalizeRegistrationNumber,
} from '../services/vehicleService.ts';
import { bootstrapAdminSchema, loginSchema } from '../shared/schemas/auth.ts';
import { createDriverSchema, resetDriverPasswordSchema } from '../shared/schemas/driver.ts';
import { updateSettingsSchema } from '../shared/schemas/settings.ts';
import {
  acknowledgeEstimatedTripSchema,
  adminCloseTripSchema,
  adminCorrectTripSchema,
  awaitingReadingSchema,
  cancelTripSchema,
  closeAwaitingAndStartSchema,
  createCorrectionRequestSchema,
  endTripSchema,
  reviewCorrectionRequestSchema,
  startTripSchema,
  takeoverTripSchema,
} from '../shared/schemas/trip.ts';
import {
  createVehicleSchema,
  regenerateVehicleQrSchema,
} from '../shared/schemas/vehicle.ts';
import { assertSafeTestDatabase } from './testDb.ts';

const tempPhotoRoots: string[] = [];

afterAll(async () => {
  await Promise.all(
    tempPhotoRoots.map((dir) => fs.rm(dir, { recursive: true, force: true }).catch(() => {}))
  );
});

describe('Test DB isolation guard', () => {
  it('refuses to run when TEST_SQL_DB_NAME is missing', () => {
    expect(() =>
      assertSafeTestDatabase({
        NODE_ENV: 'test',
        SQL_DB_NAME: 'fleet_dev',
      })
    ).toThrow(/TEST_SQL_DB_NAME is not set/);
  });

  it('refuses to run when TEST_SQL_DB_NAME matches SQL_DB_NAME', () => {
    expect(() =>
      assertSafeTestDatabase({
        NODE_ENV: 'test',
        SQL_DB_NAME: 'fleet_test_shared',
        TEST_SQL_DB_NAME: 'fleet_test_shared',
        TEST_SQL_HOST: 'localhost',
        TEST_SQL_USER: 'u',
        TEST_SQL_PASSWORD: 'p',
      })
    ).toThrow(/matches SQL_DB_NAME/);
  });

  it('refuses to run when TEST_SQL_DB_NAME does not contain "test"', () => {
    expect(() =>
      assertSafeTestDatabase({
        NODE_ENV: 'test',
        SQL_DB_NAME: 'fleet_dev',
        TEST_SQL_DB_NAME: 'fleet_prod',
        TEST_SQL_HOST: 'localhost',
        TEST_SQL_USER: 'u',
        TEST_SQL_PASSWORD: 'p',
      })
    ).toThrow(/must contain "test"/);
  });

  it('accepts a dedicated test database distinct from SQL_DB_NAME', () => {
    const cfg = assertSafeTestDatabase({
      NODE_ENV: 'test',
      SQL_DB_NAME: 'fleet_dev',
      TEST_SQL_DB_NAME: 'fleet_test',
      TEST_SQL_HOST: '127.0.0.1',
      TEST_SQL_USER: 'test_user',
      TEST_SQL_PASSWORD: 'secret',
    });
    expect(cfg.database).toBe('fleet_test');
  });
});

describe('Password hashing, audit sanitization, and Zod validation', () => {
  it('hashes and verifies passwords with scrypt', async () => {
    const hash = await hashPassword('FleetPass!2026');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('FleetPass!2026', hash)).toBe(true);
    expect(await verifyPassword('WrongPass!2026', hash)).toBe(false);
  });

  it('produces deterministic SHA-256 session token hashes', () => {
    const h1 = hashSessionToken('abc123');
    const h2 = hashSessionToken('abc123');
    expect(h1).toBe(h2);
    expect(h1).not.toBe('abc123');
  });

  it('strips passwords, hashes, and tokens from audit log payloads', () => {
    const sanitized = sanitizeAuditValue({
      username: 'driver1',
      password: 'SecretPassword123',
      passwordHash: 'scrypt$salt$hash',
      newPassword: 'AnotherSecret123',
      tokenHash: 'deadbeef',
      nested: {
        secretKey: 'should-be-removed',
        licenceExpiry: '2029-01-01',
      },
    });
    expect(sanitized).toEqual({
      username: 'driver1',
      nested: {
        licenceExpiry: '2029-01-01',
      },
    });
  });

  it('normalizes vehicle registration numbers consistently', () => {
    expect(normalizeRegistrationNumber(' mh 12 ab 1234 ')).toBe('MH12AB1234');
    expect(normalizeRegistrationNumber('MH12AB1234')).toBe('MH12AB1234');
  });

  it('generates unique random vehicle QR codes with unambiguous characters', () => {
    const generated = new Set<string>();
    for (let i = 0; i < 50; i += 1) {
      const code = generateVehicleQrCode();
      expect(code).toMatch(/^v_[abcdefghjkmnpqrstuvwxyz23456789]{10}$/);
      generated.add(code);
    }
    expect(generated.size).toBe(50);

    expect(regenerateVehicleQrSchema.safeParse({}).success).toBe(true);
    expect(
      regenerateVehicleQrSchema.safeParse({ reason: 'Damaged dashboard QR sticker' }).success
    ).toBe(true);
    expect(
      regenerateVehicleQrSchema.safeParse({ reason: 'x'.repeat(301) }).success
    ).toBe(false);
  });

  it('converts Asia/Kolkata dates to exact UTC bounds', () => {
    const start = kolkataStartOfDayUtc('2026-12-01');
    const end = kolkataEndOfDayUtc('2026-12-01');
    expect(start.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(end.toISOString()).toBe('2026-12-01T18:29:59.999Z');
  });

  it('validates auth, settings, vehicle, driver, and Step 3/4 trip schemas', () => {
    expect(loginSchema.safeParse({ username: '9876543210', password: 'pw' }).success).toBe(true);
    expect(loginSchema.safeParse({ username: 'a', password: '' }).success).toBe(false);

    expect(
      bootstrapAdminSchema.safeParse({
        username: 'owner_1',
        name: 'Fleet Owner',
        password: 'strongpassword',
      }).success
    ).toBe(true);

    expect(
      updateSettingsSchema.safeParse({ incompleteTripHours: 12, confirmDistanceKm: 500 }).success
    ).toBe(true);

    expect(
      createVehicleSchema.safeParse({
        registrationNumber: 'MH12AB1234',
        name: 'Family Innova',
        brand: 'Toyota',
        model: 'Innova Crysta',
        vehicleType: 'SUV',
        fuelType: 'Diesel',
        currentKm: 25000,
        reserveCapacityLitres: 7.5,
        insuranceExpiry: '2027-05-01',
        pucExpiry: '',
        nextServiceKm: 30000,
      }).success
    ).toBe(true);

    // Whole kilometres required for currentKm
    expect(
      createVehicleSchema.safeParse({
        registrationNumber: 'MH12AB1234',
        name: 'Family Innova',
        brand: 'Toyota',
        model: 'Innova Crysta',
        vehicleType: 'SUV',
        fuelType: 'Diesel',
        currentKm: 25000.5,
      }).success
    ).toBe(false);

    expect(
      createDriverSchema.safeParse({
        username: '9876543210',
        name: 'Ramesh',
        password: 'Password123',
        licenceExpiry: '2030-01-15',
      }).success
    ).toBe(true);

    expect(resetDriverPasswordSchema.safeParse({ newPassword: 'short' }).success).toBe(false);

    expect(
      startTripSchema.safeParse({
        vehicleId: 1,
        startKm: 25000,
        purpose: 'Airport pickup',
        clientRequestId: 'req-12345678',
      }).success
    ).toBe(true);
    expect(
      startTripSchema.safeParse({
        vehicleId: 1,
        startKm: 25000.5,
        purpose: 'Airport pickup',
      }).success
    ).toBe(false);
    expect(
      startTripSchema.safeParse({
        vehicleId: 1,
        startKm: 25000,
        purpose: 'A',
      }).success
    ).toBe(false);

    expect(endTripSchema.safeParse({ endKm: 25150 }).success).toBe(true);
    expect(endTripSchema.safeParse({ endKm: 25150.25 }).success).toBe(false);

    expect(awaitingReadingSchema.safeParse({}).success).toBe(true);
    expect(cancelTripSchema.safeParse({ reason: 'Wrong vehicle' }).success).toBe(true);
    expect(cancelTripSchema.safeParse({ reason: 'no' }).success).toBe(false);

    // Step 4 schemas: takeover & close-and-start require photoPath and whole km
    expect(
      takeoverTripSchema.safeParse({
        readingKm: 25150,
        purpose: 'Next client visit',
        photoPath: 'odometer/2/12345-photo.jpg',
      }).success
    ).toBe(true);
    expect(
      takeoverTripSchema.safeParse({
        readingKm: 25150,
        purpose: 'Next client visit',
        photoPath: '',
      }).success
    ).toBe(false);
    expect(
      takeoverTripSchema.safeParse({
        readingKm: 25150,
        purpose: 'Next client visit',
      }).success
    ).toBe(false);

    expect(
      closeAwaitingAndStartSchema.safeParse({
        readingKm: 25200,
        purpose: 'Return drive',
        photoPath: 'odometer/2/12345-photo.jpg',
      }).success
    ).toBe(true);
    expect(
      closeAwaitingAndStartSchema.safeParse({
        readingKm: 25200,
        purpose: 'Return drive',
      }).success
    ).toBe(false);

    expect(
      adminCloseTripSchema.safeParse({
        endKm: 25300,
        reason: 'Driver checked out for day',
      }).success
    ).toBe(true);
    expect(
      adminCloseTripSchema.safeParse({
        endKm: 25300,
        reason: 'no',
      }).success
    ).toBe(false);

    expect(acknowledgeEstimatedTripSchema.safeParse({ choice: 'CONFIRMED' }).success).toBe(true);
    expect(acknowledgeEstimatedTripSchema.safeParse({ choice: 'DONT_REMEMBER' }).success).toBe(
      true
    );
    expect(acknowledgeEstimatedTripSchema.safeParse({ choice: 'OTHER' }).success).toBe(false);

    expect(
      createCorrectionRequestSchema.safeParse({
        requestedEndKm: 25100,
        reason: 'Parked in garage before second driver took vehicle',
      }).success
    ).toBe(true);
    // Photo-only correction request is accepted
    expect(
      createCorrectionRequestSchema.safeParse({
        requestedEndKm: 25100,
        photoPath: 'odometer/2/12345-photo.jpg',
      }).success
    ).toBe(true);
    // Neither reason nor photo is rejected
    expect(
      createCorrectionRequestSchema.safeParse({
        requestedEndKm: 25100,
      }).success
    ).toBe(false);

    expect(
      reviewCorrectionRequestSchema.safeParse({
        decision: 'APPROVED',
        reviewNote: 'Verified',
      }).success
    ).toBe(true);
    expect(
      adminCorrectTripSchema.safeParse({
        reason: 'Fixed digit typo without changing reading',
      }).success
    ).toBe(false);
    expect(
      adminCorrectTripSchema.safeParse({
        endKm: 25120,
        reason: 'Fixed digit typo on odometer photo',
      }).success
    ).toBe(true);
    expect(
      adminCorrectTripSchema.safeParse({
        endKm: 25150,
        nextTripStartKm: 25150,
        reason: 'Fixed linked takeover typo 251500 -> 25150',
      }).success
    ).toBe(true);
  });
});

describe('Private odometer photo signed upload & validation', () => {
  it('issues short-lived signed upload URLs, validates magic bytes, and confines files', async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'fleetkm-photo-unit-'));
    tempPhotoRoots.push(tempRoot);

    const signed = await createSignedPhotoUploadUrl(42, 'image/jpeg');
    expect(signed.storageProvider).toBe('private-local');
    expect(signed.expiresInSeconds).toBe(300);
    expect(signed.photoPath).toMatch(/^odometer\/42\/\d+-[a-zA-Z0-9-]+\.jpg$/);

    const parsedUrl = new URL(`http://localhost${signed.uploadUrl}`);
    const token = parsedUrl.searchParams.get('token') ?? '';
    expect(token.length).toBeGreaterThan(10);

    // Rejects tampered signature
    await expect(
      saveSignedPhotoUpload(`${token}tamper`, Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg', tempRoot)
    ).rejects.toThrow(/signature check failed/i);

    // Rejects non-image payload disguised as JPEG
    await expect(
      saveSignedPhotoUpload(
        token,
        Buffer.from('not a real jpeg file payload'),
        'image/jpeg',
        tempRoot
      )
    ).rejects.toThrow(/not a valid JPEG, PNG, or WebP/i);

    // Rejects empty buffer
    await expect(
      saveSignedPhotoUpload(token, Buffer.alloc(0), 'image/jpeg', tempRoot)
    ).rejects.toThrow(/empty/i);

    // Accepts valid JPEG header
    const validJpeg = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
    ]);
    const saved = await saveSignedPhotoUpload(token, validJpeg, 'image/jpeg', tempRoot);
    expect(saved.photoPath).toBe(signed.photoPath);

    await expect(verifyStoredPhotoExists(signed.photoPath, tempRoot)).resolves.toBeUndefined();
    const readBack = await readStoredPhotoForAuthorizedUser(signed.photoPath, tempRoot);
    expect(readBack.contentType).toBe('image/jpeg');
    expect(readBack.buffer.equals(validJpeg)).toBe(true);

    // Rejects path traversal & non-existent paths
    await expect(verifyStoredPhotoExists('../etc/passwd', tempRoot)).rejects.toThrow(
      /Invalid odometer photo/i
    );
    await expect(verifyStoredPhotoExists('odometer/42/missing.jpg', tempRoot)).rejects.toThrow(
      /not found/i
    );
  });
});

describe('Step 8 security, Supabase SSL, TEST_DATABASE_URL guard, and backup encryption', () => {
  it('enforces photo path ownership by uploading actor', () => {
    expect(() => assertPhotoOwnedByActor('odometer/42/photo-123.jpg', 42)).not.toThrow();
    expect(() => assertPhotoOwnedByActor('odometer/99/photo-123.jpg', 42)).toThrow(
      /belong to your account/i
    );
    expect(() => assertPhotoOwnedByActor('../odometer/42/photo-123.jpg', 42)).toThrow(
      /Invalid odometer photo/i
    );
  });

  it('auto-enables SSL for remote Supabase URLs and keeps local/private IP SSL disabled unless overridden', () => {
    const prevSqlSsl = process.env.SQL_SSL;
    try {
      delete process.env.SQL_SSL;
      expect(
        shouldEnableSslForHostOrUrl('postgresql://postgres:secret@db.abcxyz.supabase.co:5432/postgres')
      ).toBe(true);
      expect(shouldEnableSslForHostOrUrl('postgresql://postgres:secret@127.0.0.1:5432/postgres')).toBe(
        false
      );

      process.env.SQL_SSL = 'true';
      expect(shouldEnableSslForHostOrUrl('10.0.0.5')).toBe(true);

      process.env.SQL_SSL = 'false';
      expect(
        shouldEnableSslForHostOrUrl('postgresql://postgres:secret@db.abcxyz.supabase.co:5432/postgres')
      ).toBe(false);
    } finally {
      if (prevSqlSsl === undefined) {
        delete process.env.SQL_SSL;
      } else {
        process.env.SQL_SSL = prevSqlSsl;
      }
    }
  });

  it('validates TEST_DATABASE_URL safety rules and refuses production/matching targets', () => {
    expect(() =>
      assertSafeTestDatabase({
        NODE_ENV: 'test',
        DATABASE_URL: 'postgresql://postgres:pw@db.proj.supabase.co:5432/postgres',
        TEST_DATABASE_URL: 'postgresql://postgres:pw@db.proj.supabase.co:5432/postgres',
      } as NodeJS.ProcessEnv)
    ).toThrow(/matches DATABASE_URL/i);

    expect(() =>
      assertSafeTestDatabase({
        NODE_ENV: 'test',
        TEST_DATABASE_URL: 'postgresql://postgres:pw@localhost:5432/fleetkm_prod',
      } as NodeJS.ProcessEnv)
    ).toThrow(/must contain "test"/i);

    const valid = assertSafeTestDatabase({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://postgres:pw@db.proj.supabase.co:5432/postgres',
      TEST_DATABASE_URL: 'postgresql://postgres:pw@localhost:5432/fleetkm_test',
    } as NodeJS.ProcessEnv);
    expect(valid.database).toBe('fleetkm_test');
    expect(valid.connectionString).toContain('fleetkm_test');
  });

  it('encrypts and decrypts backup payloads with AES-256-GCM and rejects wrong keys or tampering', () => {
    const payload = {
      version: 1 as const,
      createdAt: '2026-12-01T00:00:00.000Z',
      sourceLabel: 'unit-test',
      tables: {
        settings: [],
        users: [],
        vehicles: [{ id: 1, registration_number: 'MH12AB1234' }],
        trips: [],
        correction_requests: [],
        audit_logs: [],
      },
      photos: [],
    };
    const key = 'FleetKM-Super-Strong-Backup-Key-2026!';

    const encrypted = encryptBackupPayload(payload, key);
    const decrypted = decryptBackupPayload(encrypted, key);
    expect(decrypted).toEqual(payload);

    expect(() => decryptBackupPayload(encrypted, 'Wrong-Passphrase-123456')).toThrow();

    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1] ^= 0xff;
    expect(() => decryptBackupPayload(tampered, key)).toThrow();
  });
});

