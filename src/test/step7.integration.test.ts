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
  'Step 7 Trip History Filters, Reports & CSV Export (Isolated Test DB)',
  () => {
    let db: AppDatabase;
    let pool: Pool;
    let reset: () => Promise<void>;
    let server: http.Server;
    let baseUrl: string;
    let tempPhotoRoot: string;

    beforeAll(async () => {
      tempPhotoRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'fleetkm-step7-photos-'));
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

    async function requestText(reqPath: string, token: string) {
      const res = await fetch(`${baseUrl}${reqPath}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const text = await res.text();
      return { status: res.status, headers: res.headers, text };
    }

    async function setupSampleScenario() {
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
          registrationNumber: 'MH12RP1001',
          name: 'Innova Reports',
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
          registrationNumber: 'MH14RP2002',
          name: 'City Reports',
          brand: 'Honda',
          model: 'City',
          vehicleType: 'Sedan',
          fuelType: 'Petrol',
          currentKm: 10000,
        },
      });

      const d1Res = await requestJson('/api/admin/drivers', {
        method: 'POST',
        token: adminToken,
        body: {
          username: 'driver_a',
          name: 'Asha Driver',
          password: 'Password123',
        },
      });
      const d2Res = await requestJson('/api/admin/drivers', {
        method: 'POST',
        token: adminToken,
        body: {
          username: 'driver_b',
          name: 'Bala Driver',
          password: 'Password123',
        },
      });

      const d1Login = await requestJson('/api/auth/login', {
        method: 'POST',
        body: { username: 'driver_a', password: 'Password123' },
      });
      const d2Login = await requestJson('/api/auth/login', {
        method: 'POST',
        body: { username: 'driver_b', password: 'Password123' },
      });

      const d1Token = d1Login.data.token as string;
      const d2Token = d2Login.data.token as string;
      const v1Id = v1Res.data.vehicle.id as number;
      const v2Id = v2Res.data.vehicle.id as number;
      const d1Id = d1Res.data.driver.id as number;
      const d2Id = d2Res.data.driver.id as number;

      // 1) Trip crossing midnight IST: started 2026-12-01 23:30 IST, ended 2026-12-02 01:15 IST (120 km Confirmed)
      const t1Start = await requestJson('/api/trips/start', {
        method: 'POST',
        token: d1Token,
        body: { vehicleId: v1Id, startKm: 25000, purpose: '=SUM(A1) Midnight Run' },
      });
      const t1Id = t1Start.data.trip.id as number;
      await requestJson(`/api/trips/${t1Id}/end`, {
        method: 'POST',
        token: d1Token,
        body: { endKm: 25120 },
      });
      await db
        .update(trips)
        .set({
          startTime: new Date('2026-12-01T18:00:00.000Z'), // 23:30 IST on Dec 1
          endTime: new Date('2026-12-01T19:45:00.000Z'), // 01:15 IST on Dec 2
        })
        .where(eq(trips.id, t1Id));

      // 2) Cancelled trip by Driver B on V1 (started Dec 1 20:00 IST) — excluded from totals
      const t2Start = await requestJson('/api/trips/start', {
        method: 'POST',
        token: d2Token,
        body: { vehicleId: v1Id, startKm: 25120, purpose: 'Cancelled Run' },
      });
      const t2Id = t2Start.data.trip.id as number;
      await requestJson(`/api/trips/${t2Id}/cancel`, {
        method: 'POST',
        token: d2Token,
        body: { reason: 'Wrong vehicle picked' },
      });
      await db
        .update(trips)
        .set({
          startTime: new Date('2026-12-01T14:30:00.000Z'),
        })
        .where(eq(trips.id, t2Id));

      // 3) Trip with 50 km unlogged gap (25120 -> 25170) by Driver B on V1, closed by Admin as Estimated (25170 -> 25270 = 100 km Est)
      const t3Start = await requestJson('/api/trips/start', {
        method: 'POST',
        token: d2Token,
        body: { vehicleId: v1Id, startKm: 25170, purpose: '+1+1 Site Visit' },
      });
      const t3Id = t3Start.data.trip.id as number;
      await requestJson(`/api/trips/${t3Id}/admin-close`, {
        method: 'POST',
        token: adminToken,
        body: {
          endKm: 25270,
          reason: 'Admin closed from garage log',
          confirmedAtActualEnd: false,
        },
      });
      await db
        .update(trips)
        .set({
          startTime: new Date('2026-12-02T03:30:00.000Z'), // 09:00 IST on Dec 2
          endTime: new Date('2026-12-02T05:30:00.000Z'),
        })
        .where(eq(trips.id, t3Id));

      // 4) Driver A on V2 started 2026-12-02 00:30 IST (= Dec 1 19:00 UTC) -> 80 km Confirmed
      const t4Start = await requestJson('/api/trips/start', {
        method: 'POST',
        token: d1Token,
        body: { vehicleId: v2Id, startKm: 10000, purpose: 'Early Morning Drop' },
      });
      const t4Id = t4Start.data.trip.id as number;
      await requestJson(`/api/trips/${t4Id}/end`, {
        method: 'POST',
        token: d1Token,
        body: { endKm: 10080 },
      });
      await db
        .update(trips)
        .set({
          startTime: new Date('2026-12-01T19:00:00.000Z'), // 00:30 IST on Dec 2
          endTime: new Date('2026-12-01T20:15:00.000Z'),
        })
        .where(eq(trips.id, t4Id));

      return { adminToken, d1Token, d2Token, v1Id, v2Id, d1Id, d2Id, t1Id, t2Id, t3Id, t4Id };
    }

    it('filters and paginates admin trip history and generates formula-safe CSV matching filters', async () => {
      const ctx = await setupSampleScenario();

      // Page 1, pageSize 2 across all 4 trips
      const page1 = await requestJson('/api/admin/trips?page=1&pageSize=2', {
        token: ctx.adminToken,
      });
      expect(page1.status).toBe(200);
      expect(page1.data.trips).toHaveLength(2);
      expect(page1.data.pagination).toEqual({
        page: 1,
        pageSize: 2,
        totalCount: 4,
        totalPages: 2,
      });

      const page2 = await requestJson('/api/admin/trips?page=2&pageSize=2', {
        token: ctx.adminToken,
      });
      expect(page2.status).toBe(200);
      expect(page2.data.trips).toHaveLength(2);

      // Filter by vehicle 1, driver B, Dec 2 IST
      const filtered = await requestJson(
        `/api/admin/trips?vehicleId=${ctx.v1Id}&driverId=${ctx.d2Id}&startDate=2026-12-02&endDate=2026-12-02`,
        { token: ctx.adminToken }
      );
      expect(filtered.status).toBe(200);
      expect(filtered.data.trips).toHaveLength(1);
      expect(filtered.data.trips[0].id).toBe(ctx.t3Id);
      expect(filtered.data.trips[0].gapBeforeKm).toBe(50);

      // CSV export matching filter + formula injection neutralization
      const csvRes = await requestText(
        `/api/admin/trips/export?startDate=2026-12-01&endDate=2026-12-02`,
        ctx.adminToken
      );
      expect(csvRes.status).toBe(200);
      expect(csvRes.headers.get('content-type')).toContain('text/csv');
      expect(csvRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(csvRes.text).toContain('"\'=SUM(A1) Midnight Run"');
      expect(csvRes.text).toContain('"\'+1+1 Site Visit"');
    });

    it('computes vehicle, driver, and date reports accurately across midnight, cancelled, Estimated, and gap cases', async () => {
      const ctx = await setupSampleScenario();

      // Dec 1 IST daily report: only Trip 101 (midnight crossing 120 km) counted; cancelled Trip 102 excluded; Trip 104 (00:30 IST Dec 2) NOT in Dec 1
      const dec1Res = await requestJson('/api/admin/reports?period=daily&date=2026-12-01', {
        token: ctx.adminToken,
      });
      expect(dec1Res.status).toBe(200);
      expect(dec1Res.data.report.summary).toMatchObject({
        tripCount: 1,
        confirmedKm: 120,
        estimatedKm: 0,
        totalKm: 120,
        unassignedKm: 0,
        cancelledTripsExcluded: 1,
      });

      // Custom Dec 1..2 full range
      const fullRes = await requestJson(
        '/api/admin/reports?period=custom&startDate=2026-12-01&endDate=2026-12-02',
        { token: ctx.adminToken }
      );
      expect(fullRes.status).toBe(200);
      expect(fullRes.data.report.summary).toMatchObject({
        tripCount: 3,
        confirmedTrips: 2,
        estimatedTrips: 1,
        confirmedKm: 200,
        estimatedKm: 100,
        totalKm: 300,
        unassignedKm: 50,
        cancelledTripsExcluded: 1,
      });

      // Drivers never receive unassigned KM
      const driverB = fullRes.data.report.byDriver.find(
        (d: { driverId: number }) => d.driverId === ctx.d2Id
      );
      expect(driverB).toMatchObject({
        tripCount: 1,
        confirmedKm: 0,
        estimatedKm: 100,
        totalKm: 100,
      });
    });

    it('strictly isolates drivers to their own trip records and reports', async () => {
      const ctx = await setupSampleScenario();

      // Driver A blocked from admin endpoints
      const adminTripsDeny = await requestJson('/api/admin/trips', { token: ctx.d1Token });
      expect(adminTripsDeny.status).toBe(403);

      const adminReportDeny = await requestJson('/api/admin/reports', { token: ctx.d1Token });
      expect(adminReportDeny.status).toBe(403);

      const adminCsvDeny = await requestText('/api/admin/trips/export', ctx.d1Token);
      expect(adminCsvDeny.status).toBe(403);

      // Driver A querying with another driverId is rejected with 403
      const crossDriverTrips = await requestJson(`/api/driver/trips?driverId=${ctx.d2Id}`, {
        token: ctx.d1Token,
      });
      expect(crossDriverTrips.status).toBe(403);

      const crossDriverReports = await requestJson(`/api/driver/reports?driverId=${ctx.d2Id}`, {
        token: ctx.d1Token,
      });
      expect(crossDriverReports.status).toBe(403);

      // Driver A sees ONLY Driver A's trips (t1 & t4 = 200 km confirmed)
      const myTrips = await requestJson('/api/driver/trips', { token: ctx.d1Token });
      expect(myTrips.status).toBe(200);
      expect(myTrips.data.trips).toHaveLength(2);
      expect(
        myTrips.data.trips.every((t: { driverId: number }) => t.driverId === ctx.d1Id)
      ).toBe(true);

      // Driver B sees ONLY Driver B's trips (t2 cancelled, t3 estimated), report excludes cancelled & hides vehicle gap
      const d2Report = await requestJson(
        '/api/driver/reports?period=custom&startDate=2026-12-01&endDate=2026-12-02',
        { token: ctx.d2Token }
      );
      expect(d2Report.status).toBe(200);
      expect(d2Report.data.report.summary).toMatchObject({
        tripCount: 1,
        confirmedKm: 0,
        estimatedKm: 100,
        totalKm: 100,
        unassignedKm: 0,
        cancelledTripsExcluded: 1,
      });
    });
  }
);
