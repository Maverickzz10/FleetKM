import fs from 'node:fs/promises';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import type { AppDatabase } from '../db/index.ts';
import { createApp } from '../server/app.ts';
import { seedAdminFromEnv } from '../services/authService.ts';
import { createIsolatedTestDb } from './testDb.ts';

const hasIsolatedTestDb = Boolean(process.env.TEST_SQL_DB_NAME?.trim());

// Minimal valid 1x1 JPEG bytes for signed private photo upload tests
const SAMPLE_JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48,
  0x00, 0x48, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01,
  0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00, 0x14, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x09, 0xff, 0xda, 0x00, 0x08,
  0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xd2, 0xcf, 0x20, 0xff, 0xd9,
]);

describe.skipIf(!hasIsolatedTestDb)('Step 4 Incomplete Trips & Takeover (Isolated Test DB)', () => {
  let db: AppDatabase;
  let pool: Pool;
  let reset: () => Promise<void>;
  let server: http.Server;
  let baseUrl: string;
  let tempPhotoRoot: string;

  beforeAll(async () => {
    tempPhotoRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'fleetkm-step4-photos-'));
    const conn = await createIsolatedTestDb();
    db = conn.db;
    pool = conn.pool;
    reset = conn.reset;

    const app = createApp(db, { photoRoot: tempPhotoRoot });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  beforeEach(async () => {
    await reset();
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
    await fs.rm(tempPhotoRoot, { recursive: true, force: true }).catch(() => {});
  });

  async function requestJson(
    reqPath: string,
    options: { method?: string; body?: unknown; token?: string } = {}
  ) {
    const headers: Record<string, string> = {};
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (options.token) headers.Authorization = `Bearer ${options.token}`;

    const res = await fetch(`${baseUrl}${reqPath}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const data = await res.json();
    return { status: res.status, data };
  }

  async function uploadSignedPhoto(token: string): Promise<string> {
    const signRes = await requestJson('/api/photos/upload-url', {
      method: 'POST',
      token,
      body: { contentType: 'image/jpeg' },
    });
    expect(signRes.status).toBe(200);

    const putRes = await fetch(`${baseUrl}${signRes.data.uploadUrl as string}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/jpeg' },
      body: SAMPLE_JPEG_BYTES,
    });
    expect(putRes.status).toBe(200);
    return signRes.data.photoPath as string;
  }

  async function setupFleet() {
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

    const v1Res = await requestJson('/api/admin/vehicles', {
      method: 'POST',
      token: adminToken,
      body: {
        registrationNumber: 'MH12AB1234',
        name: 'Family Innova',
        brand: 'Toyota',
        model: 'Innova Crysta',
        vehicleType: 'SUV',
        fuelType: 'Diesel',
        currentKm: 25000,
      },
    });
    const v2Res = await requestJson('/api/admin/vehicles', {
      method: 'POST',
      token: adminToken,
      body: {
        registrationNumber: 'MH14XY5678',
        name: 'City Honda',
        brand: 'Honda',
        model: 'City',
        vehicleType: 'Sedan',
        fuelType: 'Petrol',
        currentKm: 10000,
      },
    });

    for (const d of [
      { username: 'driver_a', name: 'Driver A' },
      { username: 'driver_b', name: 'Driver B' },
      { username: 'driver_c', name: 'Driver C' },
    ]) {
      await requestJson('/api/admin/drivers', {
        method: 'POST',
        token: adminToken,
        body: { ...d, password: 'DriverPassword123' },
      });
    }

    const [aLogin, bLogin, cLogin] = await Promise.all([
      requestJson('/api/auth/login', {
        method: 'POST',
        body: { username: 'driver_a', password: 'DriverPassword123' },
      }),
      requestJson('/api/auth/login', {
        method: 'POST',
        body: { username: 'driver_b', password: 'DriverPassword123' },
      }),
      requestJson('/api/auth/login', {
        method: 'POST',
        body: { username: 'driver_c', password: 'DriverPassword123' },
      }),
    ]);

    return {
      adminToken,
      driverAToken: aLogin.data.token as string,
      driverBToken: bLogin.data.token as string,
      driverCToken: cLogin.data.token as string,
      vehicle1Id: v1Res.data.vehicle.id as number,
      vehicle2Id: v2Res.data.vehicle.id as number,
    };
  }

  it('A starts at 25,000 and B takes over at 25,150 with photo -> A is 150 km Estimated, B is active from 25,150, and photo is private', async () => {
    const { adminToken, driverAToken, driverBToken, driverCToken, vehicle1Id } = await setupFleet();

    const aStart = await requestJson('/api/trips/start', {
      method: 'POST',
      token: driverAToken,
      body: { vehicleId: vehicle1Id, startKm: 25000, purpose: 'Site inspection' },
    });
    expect(aStart.status).toBe(201);
    const openTripId = aStart.data.trip.id as number;

    // Driver B sees vehicle as In use with openTrip summary
    const bHome = await requestJson('/api/driver/home', { token: driverBToken });
    const v1Summary = (
      bHome.data.vehicles as Array<{ id: number; availabilityStatus: string; openTrip: { id: number } | null }>
    ).find((v) => v.id === vehicle1Id);
    expect(v1Summary?.availabilityStatus).toBe('In use');
    expect(v1Summary?.openTrip?.id).toBe(openTripId);

    // Lower reading than A's 25,000 is rejected
    const photoB = await uploadSignedPhoto(driverBToken);
    const lowerTakeover = await requestJson(`/api/trips/${openTripId}/takeover`, {
      method: 'POST',
      token: driverBToken,
      body: { readingKm: 24990, purpose: 'Airport drop', photoPath: photoB },
    });
    expect(lowerTakeover.status).toBe(400);

    // Takeover without a photo or fabricated photoPath is rejected
    const noPhotoTakeover = await requestJson(`/api/trips/${openTripId}/takeover`, {
      method: 'POST',
      token: driverBToken,
      body: { readingKm: 25150, purpose: 'Airport drop' },
    });
    expect(noPhotoTakeover.status).toBe(400);

    const fakePhotoTakeover = await requestJson(`/api/trips/${openTripId}/takeover`, {
      method: 'POST',
      token: driverBToken,
      body: {
        readingKm: 25150,
        purpose: 'Airport drop',
        photoPath: 'odometer/2/nonexistent.jpg',
      },
    });
    expect(fakePhotoTakeover.status).toBe(400);

    // Valid takeover at 25,150 succeeds atomically
    const takeover = await requestJson(`/api/trips/${openTripId}/takeover`, {
      method: 'POST',
      token: driverBToken,
      body: {
        readingKm: 25150,
        purpose: 'Airport drop',
        photoPath: photoB,
        clientRequestId: 'takeover-req-1234',
      },
    });
    expect(takeover.status).toBe(201);
    expect(takeover.data.closedTrip.status).toBe('COMPLETED');
    expect(takeover.data.closedTrip.distance).toBe(150);
    expect(takeover.data.closedTrip.isEstimated).toBe(true);
    expect(takeover.data.closedTrip.closureType).toBe('NEXT_DRIVER');
    expect(takeover.data.closedTrip.confirmedAt).toBeNull();
    expect(takeover.data.newTrip.status).toBe('ACTIVE');
    expect(takeover.data.newTrip.startKm).toBe(25150);
    expect(takeover.data.newTrip.gapBeforeKm).toBe(0);

    // Photo visibility: Admin, Driver A, Driver B can view; unrelated Driver C receives 403
    for (const allowedToken of [adminToken, driverAToken, driverBToken]) {
      const photoRes = await fetch(`${baseUrl}/api/trips/${openTripId}/photo`, {
        headers: { Authorization: `Bearer ${allowedToken}` },
      });
      expect(photoRes.status).toBe(200);
      expect(photoRes.headers.get('cache-control')).toContain('no-store');
    }

    const forbiddenPhoto = await fetch(`${baseUrl}/api/trips/${openTripId}/photo`, {
      headers: { Authorization: `Bearer ${driverCToken}` },
    });
    expect(forbiddenPhoto.status).toBe(403);
  });

  it('allows only one of two simultaneous takeovers on the same trip', async () => {
    const { driverAToken, driverBToken, driverCToken, vehicle1Id } = await setupFleet();

    const aStart = await requestJson('/api/trips/start', {
      method: 'POST',
      token: driverAToken,
      body: { vehicleId: vehicle1Id, startKm: 25000, purpose: 'Morning trip' },
    });
    const openTripId = aStart.data.trip.id as number;

    const [photoB, photoC] = await Promise.all([
      uploadSignedPhoto(driverBToken),
      uploadSignedPhoto(driverCToken),
    ]);

    const [rB, rC] = await Promise.all([
      requestJson(`/api/trips/${openTripId}/takeover`, {
        method: 'POST',
        token: driverBToken,
        body: { readingKm: 25120, purpose: 'B takeover', photoPath: photoB },
      }),
      requestJson(`/api/trips/${openTripId}/takeover`, {
        method: 'POST',
        token: driverCToken,
        body: { readingKm: 25120, purpose: 'C takeover', photoPath: photoC },
      }),
    ]);

    expect([rB.status, rC.status].sort((x, y) => x - y)).toEqual([201, 409]);
  });

  it('rolls back the entire takeover transaction if the new driver already has an active trip', async () => {
    const { driverAToken, driverBToken, vehicle1Id, vehicle2Id } = await setupFleet();

    const [aStart, bStart] = await Promise.all([
      requestJson('/api/trips/start', {
        method: 'POST',
        token: driverAToken,
        body: { vehicleId: vehicle1Id, startKm: 25000, purpose: 'Vehicle 1 run' },
      }),
      requestJson('/api/trips/start', {
        method: 'POST',
        token: driverBToken,
        body: { vehicleId: vehicle2Id, startKm: 10000, purpose: 'Vehicle 2 run' },
      }),
    ]);
    const tripAId = aStart.data.trip.id as number;
    expect(bStart.status).toBe(201);

    const photoB = await uploadSignedPhoto(driverBToken);
    const blockedTakeover = await requestJson(`/api/trips/${tripAId}/takeover`, {
      method: 'POST',
      token: driverBToken,
      body: { readingKm: 25080, purpose: 'Second active attempt', photoPath: photoB },
    });
    expect(blockedTakeover.status).toBe(409);

    // Driver A's trip remains ACTIVE and untouched
    const aHome = await requestJson('/api/driver/home', { token: driverAToken });
    expect(aHome.data.activeTrip?.id).toBe(tripAId);
    expect(aHome.data.activeTrip?.status).toBe('ACTIVE');
  });

  it('supports returning driver closing own AWAITING_READING trip as Estimated with photo and starting a new trip', async () => {
    const { driverAToken, vehicle1Id } = await setupFleet();

    const startRes = await requestJson('/api/trips/start', {
      method: 'POST',
      token: driverAToken,
      body: { vehicleId: vehicle1Id, startKm: 25000, purpose: 'Evening delivery' },
    });
    const awaitingTripId = startRes.data.trip.id as number;

    const markAwaiting = await requestJson(`/api/trips/${awaitingTripId}/awaiting-reading`, {
      method: 'POST',
      token: driverAToken,
      body: { reason: 'Dark garage' },
    });
    expect(markAwaiting.status).toBe(200);
    expect(markAwaiting.data.trip.status).toBe('AWAITING_READING');

    // Without photo -> rejected
    const missingPhoto = await requestJson(`/api/trips/${awaitingTripId}/close-and-start`, {
      method: 'POST',
      token: driverAToken,
      body: { readingKm: 25060, purpose: 'Next morning trip' },
    });
    expect(missingPhoto.status).toBe(400);

    // With photo -> atomically closes awaiting trip as Estimated and starts new ACTIVE trip
    const photoA = await uploadSignedPhoto(driverAToken);
    const closeAndStart = await requestJson(`/api/trips/${awaitingTripId}/close-and-start`, {
      method: 'POST',
      token: driverAToken,
      body: { readingKm: 25060, purpose: 'Next morning trip', photoPath: photoA },
    });
    expect(closeAndStart.status).toBe(201);
    expect(closeAndStart.data.closedTrip.status).toBe('COMPLETED');
    expect(closeAndStart.data.closedTrip.isEstimated).toBe(true);
    expect(closeAndStart.data.closedTrip.distance).toBe(60);
    expect(closeAndStart.data.newTrip.status).toBe('ACTIVE');
    expect(closeAndStart.data.newTrip.startKm).toBe(25060);
  });

  it('supports Admin closure, Estimated trip acknowledgement/dispute, and correction approval preserving next trip startKm', async () => {
    const { adminToken, driverAToken, driverBToken, vehicle1Id, vehicle2Id } = await setupFleet();

    // 1. Admin closes an open trip with reason -> marked Estimated unless confirmed
    const v2Start = await requestJson('/api/trips/start', {
      method: 'POST',
      token: driverAToken,
      body: { vehicleId: vehicle2Id, startKm: 10000, purpose: 'Office run' },
    });
    const v2TripId = v2Start.data.trip.id as number;

    const adminClosed = await requestJson(`/api/trips/${v2TripId}/admin-close`, {
      method: 'POST',
      token: adminToken,
      body: {
        endKm: 10045,
        reason: 'Driver forgot to end trip',
        confirmedAtActualEnd: false,
      },
    });
    expect(adminClosed.status).toBe(200);
    expect(adminClosed.data.trip.status).toBe('COMPLETED');
    expect(adminClosed.data.trip.isEstimated).toBe(true);
    expect(adminClosed.data.trip.closureType).toBe('ADMIN');

    // Driver A confirms "Looks right" -> becomes Confirmed
    const ackConfirmed = await requestJson(`/api/trips/${v2TripId}/acknowledge`, {
      method: 'POST',
      token: driverAToken,
      body: { choice: 'CONFIRMED' },
    });
    expect(ackConfirmed.status).toBe(200);
    expect(ackConfirmed.data.trip.isEstimated).toBe(false);
    expect(ackConfirmed.data.trip.confirmedAt).toBeTruthy();

    // 2. Driver A starts at 25,000, Driver B takes over at 25,150, Driver A disputes ("It was different": 25,100)
    const v1Start = await requestJson('/api/trips/start', {
      method: 'POST',
      token: driverAToken,
      body: { vehicleId: vehicle1Id, startKm: 25000, purpose: 'Client site' },
    });
    const tripAId = v1Start.data.trip.id as number;
    const photoB = await uploadSignedPhoto(driverBToken);
    const takeoverRes = await requestJson(`/api/trips/${tripAId}/takeover`, {
      method: 'POST',
      token: driverBToken,
      body: { readingKm: 25150, purpose: 'Driver B run', photoPath: photoB },
    });
    const tripBId = takeoverRes.data.newTrip.id as number;

    // Cannot claim higher than Driver B's start KM (25,150)
    const invalidDispute = await requestJson(`/api/trips/${tripAId}/correction-requests`, {
      method: 'POST',
      token: driverAToken,
      body: { requestedEndKm: 25200, reason: 'Too high reading' },
    });
    expect(invalidDispute.status).toBe(400);

    // Valid dispute: Driver A parked at 25,100 km
    const dispute = await requestJson(`/api/trips/${tripAId}/correction-requests`, {
      method: 'POST',
      token: driverAToken,
      body: {
        requestedEndKm: 25100,
        reason: 'Parked at 25,100 km; vehicle moved 50 km overnight',
      },
    });
    expect(dispute.status).toBe(201);
    const reqId = dispute.data.correctionRequest.id as number;

    // Non-admin cannot approve
    const driverApprove = await requestJson(`/api/admin/correction-requests/${reqId}/review`, {
      method: 'POST',
      token: driverAToken,
      body: { decision: 'APPROVED' },
    });
    expect(driverApprove.status).toBe(403);

    // Admin approves correction -> A = 100 km, unassignedAfterKm = 50, B still starts at 25,150
    const approved = await requestJson(`/api/admin/correction-requests/${reqId}/review`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'APPROVED', reviewNote: 'Verified logbook' },
    });
    expect(approved.status).toBe(200);
    expect(approved.data.correctionRequest.status).toBe('APPROVED');

    const adminTripsRes = await requestJson('/api/admin/trips?status=ALL', { token: adminToken });
    const allTrips = adminTripsRes.data.trips as Array<{
      id: number;
      startKm: number;
      endKm: number | null;
      distance: number | null;
      unassignedAfterKm: number;
      isEstimated: boolean;
    }>;
    const updatedA = allTrips.find((t) => t.id === tripAId);
    const updatedB = allTrips.find((t) => t.id === tripBId);
    expect(updatedA?.endKm).toBe(25100);
    expect(updatedA?.distance).toBe(100);
    expect(updatedA?.unassignedAfterKm).toBe(50);
    expect(updatedA?.isEstimated).toBe(false);
    expect(updatedB?.startKm).toBe(25150);

    // Audit log records correction & approval
    const corrLogs = await requestJson('/api/admin/audit-logs?entityType=correction', {
      token: adminToken,
    });
    const actions = (corrLogs.data.logs as Array<{ action: string }>).map((l) => l.action);
    expect(actions).toContain('CORRECTION_REQUEST_SUBMITTED');
    expect(actions).toContain('CORRECTION_REQUEST_APPROVED');
  });
});
