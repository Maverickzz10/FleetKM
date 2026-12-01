import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import type { AppDatabase } from '../db/index.ts';
import { createApp } from '../server/app.ts';
import { seedAdminFromEnv } from '../services/authService.ts';
import { createIsolatedTestDb } from './testDb.ts';

const hasIsolatedTestDb = Boolean(process.env.TEST_SQL_DB_NAME?.trim());

describe.skipIf(!hasIsolatedTestDb)('Step 2 Vehicles, Drivers, and Audit Logs (Isolated Test DB)', () => {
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

  async function loginAsAdmin() {
    await seedAdminFromEnv(db, {
      username: 'fleet_admin',
      password: 'AdminPassword123',
      name: 'Fleet Owner',
    });
    const res = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { username: 'fleet_admin', password: 'AdminPassword123' },
    });
    return res.data.token as string;
  }

  it('enforces admin-only permissions on vehicle, driver, and audit log endpoints', async () => {
    const adminToken = await loginAsAdmin();

    const createdDriver = await requestJson('/api/admin/drivers', {
      method: 'POST',
      token: adminToken,
      body: {
        username: 'driver_one',
        name: 'Driver One',
        password: 'DriverPassword123',
        licenceExpiry: '2030-05-01',
      },
    });
    expect(createdDriver.status).toBe(201);

    const driverLogin = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { username: 'driver_one', password: 'DriverPassword123' },
    });
    const driverToken = driverLogin.data.token as string;

    // Driver can read active vehicles list, but cannot hit any admin management routes
    const driverVehicles = await requestJson('/api/vehicles', { token: driverToken });
    expect(driverVehicles.status).toBe(200);

    for (const check of [
      requestJson('/api/admin/vehicles', { token: driverToken }),
      requestJson('/api/admin/vehicles', {
        method: 'POST',
        token: driverToken,
        body: {
          registrationNumber: 'MH12AB1234',
          name: 'Car',
          brand: 'Honda',
          model: 'City',
          vehicleType: 'Sedan',
          fuelType: 'Petrol',
          currentKm: 1000,
        },
      }),
      requestJson('/api/admin/drivers', { token: driverToken }),
      requestJson('/api/admin/audit-logs', { token: driverToken }),
    ]) {
      const res = await check;
      expect(res.status).toBe(403);
    }
  });

  it('rejects duplicate registration numbers and protects vehicles with history from deletion', async () => {
    const adminToken = await loginAsAdmin();

    const createFirst = await requestJson('/api/admin/vehicles', {
      method: 'POST',
      token: adminToken,
      body: {
        registrationNumber: 'MH 12 AB 1234',
        name: 'Family Innova',
        brand: 'Toyota',
        model: 'Innova Crysta',
        vehicleType: 'SUV',
        fuelType: 'Diesel',
        currentKm: 25000,
        insuranceExpiry: '2027-06-30',
        nextServiceKm: 30000,
      },
    });
    expect(createFirst.status).toBe(201);
    expect(createFirst.data.vehicle.registrationNumber).toBe('MH12AB1234');

    const duplicate = await requestJson('/api/admin/vehicles', {
      method: 'POST',
      token: adminToken,
      body: {
        registrationNumber: 'mh12ab1234',
        name: 'Duplicate',
        brand: 'Toyota',
        model: 'Etios',
        vehicleType: 'Sedan',
        fuelType: 'Petrol',
        currentKm: 1000,
      },
    });
    expect(duplicate.status).toBe(409);

    const vehicleId = createFirst.data.vehicle.id as number;
    const deleteAttempt = await requestJson(`/api/admin/vehicles/${vehicleId}`, {
      method: 'DELETE',
      token: adminToken,
    });
    expect(deleteAttempt.status).toBe(409);

    // Search & deactivate
    const editRes = await requestJson(`/api/admin/vehicles/${vehicleId}`, {
      method: 'PATCH',
      token: adminToken,
      body: {
        registrationNumber: 'MH12AB1234',
        name: 'Family Innova',
        brand: 'Toyota',
        model: 'Innova Crysta',
        vehicleType: 'SUV',
        fuelType: 'Diesel',
        currentKm: 25200,
        reason: 'Initial odometer check',
      },
    });
    expect(editRes.status).toBe(200);

    const deactivateRes = await requestJson(`/api/admin/vehicles/${vehicleId}/status`, {
      method: 'POST',
      token: adminToken,
      body: { isActive: false, reason: 'In workshop' },
    });
    expect(deactivateRes.status).toBe(200);
    expect(deactivateRes.data.vehicle.isActive).toBe(false);

    const searchInactive = await requestJson('/api/admin/vehicles?search=Innova&status=inactive', {
      token: adminToken,
    });
    expect(searchInactive.status).toBe(200);
    expect(searchInactive.data.vehicles).toHaveLength(1);
  });

  it('writes transactional audit logs without passwords and ends sessions when deactivating a driver', async () => {
    const adminToken = await loginAsAdmin();
    const secretDriverPw = 'InitialSecret999';
    const resetSecretPw = 'ResetSecret888';

    const createdDriver = await requestJson('/api/admin/drivers', {
      method: 'POST',
      token: adminToken,
      body: {
        username: '9876543210',
        name: 'Suresh Driver',
        password: secretDriverPw,
        licenceExpiry: '2029-12-31',
      },
    });
    expect(createdDriver.status).toBe(201);
    const driverId = createdDriver.data.driver.id as number;

    // Driver logs in
    const driverLogin = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { username: '9876543210', password: secretDriverPw },
    });
    expect(driverLogin.status).toBe(200);
    const driverToken = driverLogin.data.token as string;

    // Reset password -> invalidates old session, logs action without password
    const resetRes = await requestJson(`/api/admin/drivers/${driverId}/reset-password`, {
      method: 'POST',
      token: adminToken,
      body: { newPassword: resetSecretPw, reason: 'Driver requested reset' },
    });
    expect(resetRes.status).toBe(200);

    const oldSessionCheck = await requestJson('/api/auth/me', { token: driverToken });
    expect(oldSessionCheck.status).toBe(401);

    const newLogin = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { username: '9876543210', password: resetSecretPw },
    });
    expect(newLogin.status).toBe(200);
    const freshDriverToken = newLogin.data.token as string;

    // Deactivate driver -> ends active sessions immediately
    const deactivateRes = await requestJson(`/api/admin/drivers/${driverId}/status`, {
      method: 'POST',
      token: adminToken,
      body: { isActive: false, reason: 'Left fleet' },
    });
    expect(deactivateRes.status).toBe(200);

    const afterDeactivate = await requestJson('/api/auth/me', { token: freshDriverToken });
    expect(afterDeactivate.status).toBe(401);

    // Permanent deletion is blocked because driver has history
    const deleteAttempt = await requestJson(`/api/admin/drivers/${driverId}`, {
      method: 'DELETE',
      token: adminToken,
    });
    expect(deleteAttempt.status).toBe(409);

    // Verify audit logs contain all actions and zero password strings
    const logsRes = await requestJson('/api/admin/audit-logs?entityType=user', {
      token: adminToken,
    });
    expect(logsRes.status).toBe(200);
    const serializedLogs = JSON.stringify(logsRes.data.logs);
    expect(serializedLogs).not.toContain(secretDriverPw);
    expect(serializedLogs).not.toContain(resetSecretPw);
    expect(serializedLogs).not.toContain('scrypt$');

    const actions = (logsRes.data.logs as Array<{ action: string }>).map((l) => l.action);
    expect(actions).toContain('DRIVER_CREATED');
    expect(actions).toContain('DRIVER_PASSWORD_RESET');
    expect(actions).toContain('DRIVER_DEACTIVATED');
  });
});
