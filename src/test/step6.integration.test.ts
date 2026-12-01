import fs from 'node:fs/promises';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import type { AppDatabase } from '../db/index.ts';
import { trips } from '../db/schema.ts';
import { createApp } from '../server/app.ts';
import { seedAdminFromEnv } from '../services/authService.ts';
import { createIsolatedTestDb } from './testDb.ts';

const hasIsolatedTestDb = Boolean(process.env.TEST_SQL_DB_NAME?.trim());

describe.skipIf(!hasIsolatedTestDb)(
  'Step 6 QR Deep Links, Reminders & Admin Action Queues (Isolated Test DB)',
  () => {
    let db: AppDatabase;
    let pool: Pool;
    let reset: () => Promise<void>;
    let server: http.Server;
    let baseUrl: string;
    let tempPhotoRoot: string;

    beforeAll(async () => {
      tempPhotoRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'fleetkm-step6-photos-'));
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
          registrationNumber: 'MH12QR1001',
          name: 'Innova Touring',
          brand: 'Toyota',
          model: 'Innova Hycross',
          vehicleType: 'SUV',
          fuelType: 'Hybrid',
          currentKm: 12000,
        },
      });
      expect(v1Res.status).toBe(201);

      await requestJson('/api/admin/drivers', {
        method: 'POST',
        token: adminToken,
        body: {
          username: '9800011122',
          name: 'Ramesh',
          password: 'DriverPassword123',
        },
      });
      await requestJson('/api/admin/drivers', {
        method: 'POST',
        token: adminToken,
        body: {
          username: '9800033344',
          name: 'Suresh',
          password: 'DriverPassword123',
        },
      });

      const d1Login = await requestJson('/api/auth/login', {
        method: 'POST',
        body: { username: '9800011122', password: 'DriverPassword123' },
      });
      const d2Login = await requestJson('/api/auth/login', {
        method: 'POST',
        body: { username: '9800033344', password: 'DriverPassword123' },
      });

      return {
        adminToken,
        driver1Token: d1Login.data.token as string,
        driver2Token: d2Login.data.token as string,
        vehicle: v1Res.data.vehicle as { id: number; qrCode: string; registrationNumber: string },
      };
    }

    it('assigns unique random QR codes, resolves deep-link states (Start / Continue / Take Over), and rotates codes with audit log', async () => {
      const { adminToken, driver1Token, driver2Token, vehicle } = await setupFleet();

      expect(vehicle.qrCode).toMatch(/^v_[abcdefghjkmnpqrstuvwxyz23456789]{10}$/);

      // Unauthenticated QR context lookup must be rejected
      const unauth = await requestJson(`/api/vehicles/code/${vehicle.qrCode}/trip-context`);
      expect(unauth.status).toBe(401);

      // Invalid format returns 400; unknown code returns 404
      const invalid = await requestJson('/api/vehicles/code/x/trip-context', {
        token: driver1Token,
      });
      expect(invalid.status).toBe(400);
      const missing = await requestJson('/api/vehicles/code/v_missing9999/trip-context', {
        token: driver1Token,
      });
      expect(missing.status).toBe(404);

      // Available state when scanned by driver 1
      const availableCtx = await requestJson(`/api/vehicles/code/${vehicle.qrCode}/trip-context`, {
        token: driver1Token,
      });
      expect(availableCtx.status).toBe(200);
      expect(availableCtx.data.vehicle.id).toBe(vehicle.id);
      expect(availableCtx.data.vehicle.availabilityStatus).toBe('Available');
      expect(availableCtx.data.vehicle.openTrip).toBeNull();

      // Start a trip on the vehicle as Driver 1
      const startRes = await requestJson('/api/trips/start', {
        method: 'POST',
        token: driver1Token,
        body: {
          vehicleId: vehicle.id,
          startKm: 12000,
          purpose: 'Airport run',
        },
      });
      expect(startRes.status).toBe(201);

      // Driver 1 scanning sees their active trip (Continue / End)
      const driver1Ctx = await requestJson(`/api/vehicles/code/${vehicle.qrCode}/trip-context`, {
        token: driver1Token,
      });
      expect(driver1Ctx.status).toBe(200);
      expect(driver1Ctx.data.activeTrip?.id).toBe(startRes.data.trip.id);

      // Driver 2 scanning sees "In use" with openTrip details (Take Over)
      const driver2Ctx = await requestJson(`/api/vehicles/code/${vehicle.qrCode}/trip-context`, {
        token: driver2Token,
      });
      expect(driver2Ctx.status).toBe(200);
      expect(driver2Ctx.data.vehicle.availabilityStatus).toBe('In use');
      expect(driver2Ctx.data.vehicle.openTrip?.driverName).toBe('Ramesh');

      // Driver cannot regenerate QR codes
      const forbiddenRegen = await requestJson(`/api/admin/vehicles/${vehicle.id}/regenerate-qr`, {
        method: 'POST',
        token: driver1Token,
        body: { reason: 'Driver attempt' },
      });
      expect(forbiddenRegen.status).toBe(403);

      // Admin regenerates QR code -> old code stops resolving, new code resolves, audit log written
      const oldCode = vehicle.qrCode;
      const regenRes = await requestJson(`/api/admin/vehicles/${vehicle.id}/regenerate-qr`, {
        method: 'POST',
        token: adminToken,
        body: { reason: 'Replaced worn dashboard sticker' },
      });
      expect(regenRes.status).toBe(200);
      const newCode = regenRes.data.vehicle.qrCode as string;
      expect(newCode).not.toBe(oldCode);
      expect(newCode).toMatch(/^v_[abcdefghjkmnpqrstuvwxyz23456789]{10}$/);

      const oldLookup = await requestJson(`/api/vehicles/code/${oldCode}/trip-context`, {
        token: driver2Token,
      });
      expect(oldLookup.status).toBe(404);

      const newLookup = await requestJson(`/api/vehicles/code/${newCode}/trip-context`, {
        token: driver2Token,
      });
      expect(newLookup.status).toBe(200);
      expect(newLookup.data.vehicle.id).toBe(vehicle.id);

      const logsRes = await requestJson('/api/admin/audit-logs?action=VEHICLE_QR_REGENERATED', {
        token: adminToken,
      });
      expect(logsRes.status).toBe(200);
      expect(logsRes.data.logs.length).toBe(1);
      expect(logsRes.data.logs[0].oldValue.qrCode).toBe(oldCode);
      expect(logsRes.data.logs[0].newValue.qrCode).toBe(newCode);
    });

    it('populates driver reminders (overdue open trips & estimated closures) and admin overview action queues', async () => {
      const { adminToken, driver1Token, driver2Token, vehicle } = await setupFleet();

      // Trip 1 by Driver 1, started 15 hours ago (> 12h limit)
      const start1 = await requestJson('/api/trips/start', {
        method: 'POST',
        token: driver1Token,
        body: {
          vehicleId: vehicle.id,
          startKm: 12000,
          purpose: 'Outstation morning drop',
        },
      });
      expect(start1.status).toBe(201);
      const trip1Id = start1.data.trip.id as number;

      const fifteenHoursAgo = new Date(Date.now() - 15 * 60 * 60 * 1000);
      await db.update(trips).set({ startTime: fifteenHoursAgo }).where(eq(trips.id, trip1Id));

      // Driver home shows overdue reminder; admin overview lists it under incompleteTrips
      const driver1HomeOverdue = await requestJson('/api/driver/home', { token: driver1Token });
      expect(driver1HomeOverdue.status).toBe(200);
      expect(driver1HomeOverdue.data.activeTrip.isOverdueIncomplete).toBe(true);

      const adminOverviewOpen = await requestJson('/api/admin/overview', { token: adminToken });
      expect(adminOverviewOpen.status).toBe(200);
      expect(adminOverviewOpen.data.stats.incompleteTripsCount).toBe(1);
      expect(adminOverviewOpen.data.incompleteTrips).toHaveLength(1);
      expect(adminOverviewOpen.data.incompleteTrips[0].id).toBe(trip1Id);

      // Admin closes Trip 1 as Estimated -> Driver 1 receives an estimated closure reminder
      const adminClose = await requestJson(`/api/trips/${trip1Id}/admin-close`, {
        method: 'POST',
        token: adminToken,
        body: {
          endKm: 12180,
          reason: 'Closed by office at night',
        },
      });
      expect(adminClose.status).toBe(200);

      const driver1HomeClosed = await requestJson('/api/driver/home', { token: driver1Token });
      expect(driver1HomeClosed.data.estimatedTripsNeedingAck).toHaveLength(1);
      expect(driver1HomeClosed.data.estimatedTripsNeedingAck[0].id).toBe(trip1Id);

      // Driver 1 disputes the estimate -> Admin overview lists pending correction request
      const disputeRes = await requestJson(`/api/trips/${trip1Id}/correction-requests`, {
        method: 'POST',
        token: driver1Token,
        body: {
          requestedEndKm: 12140,
          reason: 'Parked early; another trip moved 40 km',
        },
      });
      expect(disputeRes.status).toBe(201);

      // Driver 2 starts a second trip 14h ago so both queues are simultaneously testable
      const start2 = await requestJson('/api/trips/start', {
        method: 'POST',
        token: driver2Token,
        body: {
          vehicleId: vehicle.id,
          startKm: 12180,
          purpose: 'Evening warehouse pickup',
        },
      });
      expect(start2.status).toBe(201);
      await db
        .update(trips)
        .set({ startTime: new Date(Date.now() - 14 * 60 * 60 * 1000) })
        .where(eq(trips.id, start2.data.trip.id as number));

      const adminOverviewBoth = await requestJson('/api/admin/overview', { token: adminToken });
      expect(adminOverviewBoth.status).toBe(200);
      expect(adminOverviewBoth.data.stats.incompleteTripsCount).toBe(1);
      expect(adminOverviewBoth.data.incompleteTrips[0].id).toBe(start2.data.trip.id);
      expect(adminOverviewBoth.data.stats.pendingCorrectionsCount).toBe(1);
      expect(adminOverviewBoth.data.pendingCorrections[0].requestedEndKm).toBe(12140);
    });
  }
);
