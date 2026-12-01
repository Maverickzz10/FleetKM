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

const SAMPLE_JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48,
  0x00, 0x48, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01,
  0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00, 0x14, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x09, 0xff, 0xda, 0x00, 0x08,
  0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xd2, 0xcf, 0x20, 0xff, 0xd9,
]);

describe.skipIf(!hasIsolatedTestDb)(
  'Step 5 Confirmations and Corrections (Isolated Test DB)',
  () => {
    let db: AppDatabase;
    let pool: Pool;
    let reset: () => Promise<void>;
    let server: http.Server;
    let baseUrl: string;
    let tempPhotoRoot: string;

    beforeAll(async () => {
      tempPhotoRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'fleetkm-step5-photos-'));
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
      ]) {
        await requestJson('/api/admin/drivers', {
          method: 'POST',
          token: adminToken,
          body: { ...d, password: 'DriverPassword123' },
        });
      }

      const [aLogin, bLogin] = await Promise.all([
        requestJson('/api/auth/login', {
          method: 'POST',
          body: { username: 'driver_a', password: 'DriverPassword123' },
        }),
        requestJson('/api/auth/login', {
          method: 'POST',
          body: { username: 'driver_b', password: 'DriverPassword123' },
        }),
      ]);

      return {
        adminToken,
        driverAToken: aLogin.data.token as string,
        driverBToken: bLogin.data.token as string,
        vehicle1Id: v1Res.data.vehicle.id as number,
        vehicle2Id: v2Res.data.vehicle.id as number,
      };
    }

    it('enforces [startKm, closingKm] bounds, preserves B startKm with dynamically calculated unassigned distance, and handles Looks right / I dont remember / Reject', async () => {
      const { adminToken, driverAToken, driverBToken, vehicle1Id, vehicle2Id } = await setupFleet();

      // 1. A starts at 25,000, B takes over at 25,150
      const aStart = await requestJson('/api/trips/start', {
        method: 'POST',
        token: driverAToken,
        body: { vehicleId: vehicle1Id, startKm: 25000, purpose: 'Site visit' },
      });
      const tripAId = aStart.data.trip.id as number;
      const photoB = await uploadSignedPhoto(driverBToken);
      const takeover = await requestJson(`/api/trips/${tripAId}/takeover`, {
        method: 'POST',
        token: driverBToken,
        body: { readingKm: 25150, purpose: 'Next driver run', photoPath: photoB },
      });
      expect(takeover.status).toBe(201);
      const tripBId = takeover.data.newTrip.id as number;

      // Requests below 25,000 or above 25,150 are rejected
      const tooLow = await requestJson(`/api/trips/${tripAId}/correction-requests`, {
        method: 'POST',
        token: driverAToken,
        body: { requestedEndKm: 24999, reason: 'Below start KM' },
      });
      expect(tooLow.status).toBe(400);

      const tooHigh = await requestJson(`/api/trips/${tripAId}/correction-requests`, {
        method: 'POST',
        token: driverAToken,
        body: { requestedEndKm: 25151, reason: 'Above closing KM' },
      });
      expect(tooHigh.status).toBe(400);

      // Valid request with supporting photo and no typed reason ("reason or photo")
      const photoA = await uploadSignedPhoto(driverAToken);
      const disputeA = await requestJson(`/api/trips/${tripAId}/correction-requests`, {
        method: 'POST',
        token: driverAToken,
        body: { requestedEndKm: 25100, photoPath: photoA },
      });
      expect(disputeA.status).toBe(201);
      const reqAId = disputeA.data.correctionRequest.id as number;

      // Admin approves with note -> A=100 km, unassignedAfterKm=50 (dynamically calculated), B still starts at 25,150
      const approveA = await requestJson(`/api/admin/correction-requests/${reqAId}/review`, {
        method: 'POST',
        token: adminToken,
        body: { decision: 'APPROVED', reviewNote: 'Photo confirms 25,100 km' },
      });
      expect(approveA.status).toBe(200);
      expect(approveA.data.correctionRequest.reviewNote).toBe('Photo confirms 25,100 km');

      const adminTrips = await requestJson('/api/admin/trips?status=ALL', { token: adminToken });
      const tripsList = adminTrips.data.trips as Array<{
        id: number;
        startKm: number;
        endKm: number | null;
        distance: number | null;
        unassignedAfterKm: number;
        isEstimated: boolean;
        confirmedAt: string | null;
      }>;
      const updatedA = tripsList.find((t) => t.id === tripAId);
      const updatedB = tripsList.find((t) => t.id === tripBId);
      expect(updatedA?.distance).toBe(100);
      expect(updatedA?.unassignedAfterKm).toBe(50);
      expect(updatedA?.isEstimated).toBe(false);
      expect(updatedA?.confirmedAt).toBeTruthy();
      expect(updatedB?.startKm).toBe(25150);

      // 2. Admin closes trip on vehicle 2 at 10,120 (no next trip yet): verify upper bound (10,120) still enforced,
      // "I don't remember" keeps Estimated and stops asking, and "Looks right" removes Estimated & sets confirmedAt.
      const t2Start = await requestJson('/api/trips/start', {
        method: 'POST',
        token: driverAToken,
        body: { vehicleId: vehicle2Id, startKm: 10000, purpose: 'Airport' },
      });
      const t2Id = t2Start.data.trip.id as number;
      await requestJson(`/api/trips/${t2Id}/admin-close`, {
        method: 'POST',
        token: adminToken,
        body: { endKm: 10120, reason: 'Closed by office', confirmedAtActualEnd: false },
      });

      // Even with no next trip, requesting above closing reading (10,120) is rejected
      const aboveAdminClose = await requestJson(`/api/trips/${t2Id}/correction-requests`, {
        method: 'POST',
        token: driverAToken,
        body: { requestedEndKm: 10125, reason: 'Too high' },
      });
      expect(aboveAdminClose.status).toBe(400);

      // "I don't remember" keeps Estimated and removes from estimatedTripsNeedingAck ("stop asking")
      const dontRemember = await requestJson(`/api/trips/${t2Id}/acknowledge`, {
        method: 'POST',
        token: driverAToken,
        body: { choice: 'DONT_REMEMBER' },
      });
      expect(dontRemember.status).toBe(200);
      expect(dontRemember.data.trip.isEstimated).toBe(true);
      expect(dontRemember.data.trip.confirmedAt).toBeNull();
      expect(dontRemember.data.trip.driverAckStatus).toBe('DONT_REMEMBER');

      const aHome = await requestJson('/api/driver/home', { token: driverAToken });
      expect(
        (aHome.data.estimatedTripsNeedingAck as Array<{ id: number }>).some((t) => t.id === t2Id)
      ).toBe(false);

      // Another admin-closed trip -> "Looks right" removes Estimated and sets confirmed_at
      const t3Start = await requestJson('/api/trips/start', {
        method: 'POST',
        token: driverBToken,
        body: { vehicleId: vehicle2Id, startKm: 10120, purpose: 'Depot run' },
      });
      const t3Id = t3Start.data.trip.id as number;
      await requestJson(`/api/trips/${t3Id}/admin-close`, {
        method: 'POST',
        token: adminToken,
        body: { endKm: 10180, reason: 'Admin end', confirmedAtActualEnd: false },
      });
      const looksRight = await requestJson(`/api/trips/${t3Id}/acknowledge`, {
        method: 'POST',
        token: driverBToken,
        body: { choice: 'CONFIRMED' },
      });
      expect(looksRight.status).toBe(200);
      expect(looksRight.data.trip.isEstimated).toBe(false);
      expect(looksRight.data.trip.confirmedAt).toBeTruthy();

      // Audit log captures every confirmation and correction action
      const [corrLogs, tripLogs] = await Promise.all([
        requestJson('/api/admin/audit-logs?entityType=correction', { token: adminToken }),
        requestJson('/api/admin/audit-logs?entityType=trip', { token: adminToken }),
      ]);
      expect((corrLogs.data.logs as Array<{ action: string }>).map((l) => l.action)).toEqual(
        expect.arrayContaining(['CORRECTION_REQUEST_SUBMITTED', 'CORRECTION_REQUEST_APPROVED'])
      );
      expect((tripLogs.data.logs as Array<{ action: string }>).map((l) => l.action)).toEqual(
        expect.arrayContaining(['TRIP_ESTIMATE_DONT_REMEMBER', 'TRIP_ESTIMATE_CONFIRMED'])
      );
    });

    it('corrects a typing mistake (251500 to 25150) with preview and linked neighbouring update so new trips can start again', async () => {
      const { adminToken, driverAToken, driverBToken, vehicle1Id, vehicle2Id } = await setupFleet();

      // Scenario A: single trip end typo 251500 instead of 25150 blocks next trip at 25150
      const start1 = await requestJson('/api/trips/start', {
        method: 'POST',
        token: driverAToken,
        body: { vehicleId: vehicle1Id, startKm: 25000, purpose: 'Client trip' },
      });
      const trip1Id = start1.data.trip.id as number;
      await requestJson(`/api/trips/${trip1Id}/end`, {
        method: 'POST',
        token: driverAToken,
        body: { endKm: 251500, confirmLargeDistance: true },
      });

      const blockedStart = await requestJson('/api/trips/start', {
        method: 'POST',
        token: driverBToken,
        body: { vehicleId: vehicle1Id, startKm: 25150, purpose: 'Next driver trip' },
      });
      expect(blockedStart.status).toBe(400);

      // Preview effect first
      const previewRes = await requestJson(`/api/admin/trips/${trip1Id}/correct/preview`, {
        method: 'POST',
        token: adminToken,
        body: { endKm: 25150 },
      });
      expect(previewRes.status).toBe(200);
      expect(previewRes.data.preview.valid).toBe(true);
      expect(previewRes.data.preview.vehicleOldCurrentKm).toBe(251500);
      expect(previewRes.data.preview.vehicleNewCurrentKm).toBe(25150);

      // Apply correction -> recalculates vehicle currentKm back to 25,150
      const correctRes = await requestJson(`/api/admin/trips/${trip1Id}/correct`, {
        method: 'POST',
        token: adminToken,
        body: { endKm: 25150, reason: 'Fixed typing mistake 251500 -> 25150' },
      });
      expect(correctRes.status).toBe(200);
      expect(correctRes.data.trip.distance).toBe(150);
      expect(correctRes.data.trip.vehicleCurrentKm).toBe(25150);

      // Now a new trip at 25,150 can start again
      const unblockedStart = await requestJson('/api/trips/start', {
        method: 'POST',
        token: driverBToken,
        body: { vehicleId: vehicle1Id, startKm: 25150, purpose: 'Next driver trip' },
      });
      expect(unblockedStart.status).toBe(201);

      // Scenario B: linked takeover typo (251500 on A.endKm and B.startKm)
      const v2Start = await requestJson('/api/trips/start', {
        method: 'POST',
        token: driverAToken,
        body: { vehicleId: vehicle2Id, startKm: 10000, purpose: 'Morning trip' },
      });
      const v2TripAId = v2Start.data.trip.id as number;
      const photoB = await uploadSignedPhoto(driverBToken);
      const v2Takeover = await requestJson(`/api/trips/${v2TripAId}/takeover`, {
        method: 'POST',
        token: driverBToken,
        body: {
          readingKm: 101500,
          purpose: 'Takeover with extra zero',
          photoPath: photoB,
          confirmLargeDistance: true,
        },
      });
      expect(v2Takeover.status).toBe(201);
      const v2TripBId = v2Takeover.data.newTrip.id as number;

      // Fixing B alone to 10,150 without fixing A is rejected as inconsistent
      const inconsistentPreview = await requestJson(
        `/api/admin/trips/${v2TripBId}/correct/preview`,
        {
          method: 'POST',
          token: adminToken,
          body: { startKm: 10150 },
        }
      );
      expect(inconsistentPreview.status).toBe(200);
      expect(inconsistentPreview.data.preview.valid).toBe(false);

      const inconsistentSave = await requestJson(`/api/admin/trips/${v2TripBId}/correct`, {
        method: 'POST',
        token: adminToken,
        body: { startKm: 10150, reason: 'Attempt without linked previous trip' },
      });
      expect(inconsistentSave.status).toBe(400);

      // Correcting linked previousTripEndKm & startKm together in ONE transaction succeeds and updates both + vehicle currentKm
      const linkedCorrect = await requestJson(`/api/admin/trips/${v2TripBId}/correct`, {
        method: 'POST',
        token: adminToken,
        body: {
          previousTripEndKm: 10150,
          startKm: 10150,
          reason: 'Fixed linked takeover typo 101500 -> 10150',
        },
      });
      expect(linkedCorrect.status).toBe(200);
      expect(linkedCorrect.data.trip.startKm).toBe(10150);
      expect(linkedCorrect.data.trip.vehicleCurrentKm).toBe(10150);

      const tripLogs = await requestJson('/api/admin/audit-logs?entityType=trip', {
        token: adminToken,
      });
      const correctedLogs = (
        tripLogs.data.logs as Array<{ action: string; entityId: string; reason: string | null }>
      ).filter((l) => l.action === 'TRIP_READING_CORRECTED');
      expect(correctedLogs.map((l) => l.entityId)).toEqual(
        expect.arrayContaining([String(trip1Id), String(v2TripAId), String(v2TripBId)])
      );
    });
  }
);
