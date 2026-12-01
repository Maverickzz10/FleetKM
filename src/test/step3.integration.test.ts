import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import type { AppDatabase } from '../db/index.ts';
import { createApp } from '../server/app.ts';
import { seedAdminFromEnv } from '../services/authService.ts';
import { createIsolatedTestDb } from './testDb.ts';

const hasIsolatedTestDb = Boolean(process.env.TEST_SQL_DB_NAME?.trim());

describe.skipIf(!hasIsolatedTestDb)('Step 3 Normal Trip Start and End (Isolated Test DB)', () => {
  let db: AppDatabase;
  let pool: Pool;
  let reset: () => Promise<void>;
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    const conn = await createIsolatedTestDb();
    db = conn.db;
    pool = conn.pool;
    reset = conn.reset;

    const app = createApp(db);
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
  });

  async function requestJson(
    path: string,
    options: { method?: string; body?: unknown; token?: string } = {}
  ) {
    const headers: Record<string, string> = {};
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (options.token) headers.Authorization = `Bearer ${options.token}`;

    const res = await fetch(`${baseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const data = await res.json();
    return { status: res.status, data };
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

    await requestJson('/api/admin/drivers', {
      method: 'POST',
      token: adminToken,
      body: {
        username: 'driver1',
        name: 'Driver One',
        password: 'DriverPassword123',
      },
    });
    await requestJson('/api/admin/drivers', {
      method: 'POST',
      token: adminToken,
      body: {
        username: 'driver2',
        name: 'Driver Two',
        password: 'DriverPassword123',
      },
    });

    const d1Login = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { username: 'driver1', password: 'DriverPassword123' },
    });
    const d2Login = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { username: 'driver2', password: 'DriverPassword123' },
    });

    return {
      adminToken,
      driver1Token: d1Login.data.token as string,
      driver2Token: d2Login.data.token as string,
      vehicle1Id: v1Res.data.vehicle.id as number,
      vehicle2Id: v2Res.data.vehicle.id as number,
    };
  }

  it('starts and ends a trip from 25,000 to 25,150 giving 150 km and updates vehicle currentKm', async () => {
    const { driver1Token, driver2Token, adminToken, vehicle1Id } = await setupFleet();

    const startRes = await requestJson('/api/trips/start', {
      method: 'POST',
      token: driver1Token,
      body: {
        vehicleId: vehicle1Id,
        startKm: 25000,
        purpose: 'Pune client meeting',
        clientRequestId: 'req-start-25000',
      },
    });
    expect(startRes.status).toBe(201);
    expect(startRes.data.trip.status).toBe('ACTIVE');
    expect(startRes.data.trip.gapBeforeKm).toBe(0);
    const tripId = startRes.data.trip.id as number;

    // Another driver cannot end driver1's trip
    const forbiddenEnd = await requestJson(`/api/trips/${tripId}/end`, {
      method: 'POST',
      token: driver2Token,
      body: { endKm: 25150 },
    });
    expect(forbiddenEnd.status).toBe(403);

    // End KM lower than start KM is rejected
    const lowerEnd = await requestJson(`/api/trips/${tripId}/end`, {
      method: 'POST',
      token: driver1Token,
      body: { endKm: 24999 },
    });
    expect(lowerEnd.status).toBe(400);

    // Valid end KM calculates 150 km and sets confirmedAt
    const endRes = await requestJson(`/api/trips/${tripId}/end`, {
      method: 'POST',
      token: driver1Token,
      body: { endKm: 25150 },
    });
    expect(endRes.status).toBe(200);
    expect(endRes.data.trip.distance).toBe(150);
    expect(endRes.data.trip.status).toBe('COMPLETED');
    expect(endRes.data.trip.isEstimated).toBe(false);
    expect(endRes.data.trip.confirmedAt).toBeTruthy();

    // Vehicle currentKm updated in same transaction
    const homeRes = await requestJson('/api/driver/home', { token: driver1Token });
    const v1 = (homeRes.data.vehicles as Array<{ id: number; currentKm: number }>).find(
      (v) => v.id === vehicle1Id
    );
    expect(v1?.currentKm).toBe(25150);

    // Lower start reading than 25,150 is rejected
    const lowerStart = await requestJson('/api/trips/start', {
      method: 'POST',
      token: driver2Token,
      body: {
        vehicleId: vehicle1Id,
        startKm: 25140,
        purpose: 'City errand',
      },
    });
    expect(lowerStart.status).toBe(400);

    // Audit entries recorded
    const logs = await requestJson('/api/admin/audit-logs?entityType=trip', {
      token: adminToken,
    });
    const actions = (logs.data.logs as Array<{ action: string }>).map((l) => l.action);
    expect(actions).toContain('TRIP_STARTED');
    expect(actions).toContain('TRIP_COMPLETED');
  });

  it('allows only one of two simultaneous starts on one vehicle and prevents one driver starting two active trips', async () => {
    const { driver1Token, driver2Token, vehicle1Id, vehicle2Id } = await setupFleet();

    const [r1, r2] = await Promise.all([
      requestJson('/api/trips/start', {
        method: 'POST',
        token: driver1Token,
        body: { vehicleId: vehicle1Id, startKm: 25000, purpose: 'Driver 1 trip' },
      }),
      requestJson('/api/trips/start', {
        method: 'POST',
        token: driver2Token,
        body: { vehicleId: vehicle1Id, startKm: 25000, purpose: 'Driver 2 trip' },
      }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const winnerToken = r1.status === 201 ? driver1Token : driver2Token;
    // Winner cannot start a second ACTIVE trip on vehicle 2
    const secondTrip = await requestJson('/api/trips/start', {
      method: 'POST',
      token: winnerToken,
      body: { vehicleId: vehicle2Id, startKm: 10000, purpose: 'Overlap trip' },
    });
    expect(secondTrip.status).toBe(409);
  });

  it('prevents duplicates on double-tap start and double-tap end', async () => {
    const { driver1Token, adminToken, vehicle1Id } = await setupFleet();

    const [s1, s2] = await Promise.all([
      requestJson('/api/trips/start', {
        method: 'POST',
        token: driver1Token,
        body: {
          vehicleId: vehicle1Id,
          startKm: 25000,
          purpose: 'Double tap start',
          clientRequestId: 'double-tap-uuid-1234',
        },
      }),
      requestJson('/api/trips/start', {
        method: 'POST',
        token: driver1Token,
        body: {
          vehicleId: vehicle1Id,
          startKm: 25000,
          purpose: 'Double tap start',
          clientRequestId: 'double-tap-uuid-1234',
        },
      }),
    ]);

    expect([200, 201]).toContain(s1.status);
    expect([200, 201]).toContain(s2.status);
    expect(s1.data.trip.id).toBe(s2.data.trip.id);

    const tripId = s1.data.trip.id as number;
    const e1 = await requestJson(`/api/trips/${tripId}/end`, {
      method: 'POST',
      token: driver1Token,
      body: { endKm: 25040 },
    });
    const e2 = await requestJson(`/api/trips/${tripId}/end`, {
      method: 'POST',
      token: driver1Token,
      body: { endKm: 25040 },
    });
    expect(e1.status).toBe(200);
    expect(e2.status).toBe(200);
    expect(e2.data.idempotentReplay).toBe(true);

    const adminTrips = await requestJson('/api/admin/trips', { token: adminToken });
    expect(adminTrips.data.trips).toHaveLength(1);
  });

  it('tracks unlogged gaps, enforces >500km confirmation, ignores cancelled readings, and handles AWAITING_READING', async () => {
    const { driver1Token, driver2Token, adminToken, vehicle1Id, vehicle2Id } = await setupFleet();

    // Unlogged gap over 500 km requires confirmation
    const unconfirmedGap = await requestJson('/api/trips/start', {
      method: 'POST',
      token: driver1Token,
      body: { vehicleId: vehicle1Id, startKm: 25600, purpose: 'Long gap trip' },
    });
    expect(unconfirmedGap.status).toBe(409);
    expect(unconfirmedGap.data.code).toBe('CONFIRMATION_REQUIRED');

    // Confirm gap -> accepted & flagged needsReview
    const confirmedGap = await requestJson('/api/trips/start', {
      method: 'POST',
      token: driver1Token,
      body: {
        vehicleId: vehicle1Id,
        startKm: 25600,
        purpose: 'Long gap trip',
        confirmLargeGap: true,
      },
    });
    expect(confirmedGap.status).toBe(201);
    expect(confirmedGap.data.trip.gapBeforeKm).toBe(600);
    expect(confirmedGap.data.trip.needsReview).toBe(true);

    // Cancel trip with reason -> restores vehicle KM to 25,000 so cancelled reading doesn't count
    const cancelled = await requestJson(`/api/trips/${confirmedGap.data.trip.id}/cancel`, {
      method: 'POST',
      token: driver1Token,
      body: { reason: 'Entered reading for wrong vehicle' },
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.data.trip.status).toBe('CANCELLED');

    // Next trip starting at 25,020 is accepted (gap = 20 km from 25,000)
    const afterCancel = await requestJson('/api/trips/start', {
      method: 'POST',
      token: driver1Token,
      body: { vehicleId: vehicle1Id, startKm: 25020, purpose: 'Actual trip' },
    });
    expect(afterCancel.status).toBe(201);
    expect(afterCancel.data.trip.gapBeforeKm).toBe(20);

    // Mark AWAITING_READING -> blocks vehicle1 for driver2, unblocks driver1 for vehicle2
    const awaiting = await requestJson(`/api/trips/${afterCancel.data.trip.id}/awaiting-reading`, {
      method: 'POST',
      token: driver1Token,
      body: { reason: 'Left keys inside' },
    });
    expect(awaiting.status).toBe(200);
    expect(awaiting.data.trip.status).toBe('AWAITING_READING');

    const blockedVehicle1 = await requestJson('/api/trips/start', {
      method: 'POST',
      token: driver2Token,
      body: { vehicleId: vehicle1Id, startKm: 25020, purpose: 'Another driver' },
    });
    expect(blockedVehicle1.status).toBe(409);

    const driver1SecondVehicle = await requestJson('/api/trips/start', {
      method: 'POST',
      token: driver1Token,
      body: { vehicleId: vehicle2Id, startKm: 10000, purpose: 'Second vehicle trip' },
    });
    expect(driver1SecondVehicle.status).toBe(201);

    // Closing AWAITING_READING without confirming actual end marks it Estimated
    const closeEstimated = await requestJson(`/api/trips/${afterCancel.data.trip.id}/end`, {
      method: 'POST',
      token: driver1Token,
      body: { endKm: 25090, confirmedAtActualEnd: false },
    });
    expect(closeEstimated.status).toBe(200);
    expect(closeEstimated.data.trip.isEstimated).toBe(true);
    expect(closeEstimated.data.trip.confirmedAt).toBeNull();

    // Admin can cancel an open trip
    const adminCancel = await requestJson(`/api/trips/${driver1SecondVehicle.data.trip.id}/cancel`, {
      method: 'POST',
      token: adminToken,
      body: { reason: 'Admin test cancellation' },
    });
    expect(adminCancel.status).toBe(200);
    expect(adminCancel.data.trip.status).toBe('CANCELLED');
  });
});
