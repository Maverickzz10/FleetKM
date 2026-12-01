import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Pool } from 'pg';
import type { AppDatabase } from '../db/index.ts';
import { users } from '../db/schema.ts';
import { createApp } from '../server/app.ts';
import { hashPassword } from '../services/password.ts';
import { seedAdminFromEnv } from '../services/authService.ts';
import { createIsolatedTestDb } from './testDb.ts';

const hasIsolatedTestDb = Boolean(process.env.TEST_SQL_DB_NAME?.trim());

describe.skipIf(!hasIsolatedTestDb)('Step 1 Auth, RBAC, and Settings (Isolated Test DB)', () => {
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

  it('rejects direct public sign-up calls with 403', async () => {
    const signup = await requestJson('/api/auth/signup', {
      method: 'POST',
      body: { username: 'intruder', password: 'password123', name: 'Intruder' },
    });
    expect(signup.status).toBe(403);

    const register = await requestJson('/api/auth/register', {
      method: 'POST',
      body: { username: 'intruder', password: 'password123', name: 'Intruder' },
    });
    expect(register.status).toBe(403);
  });

  it('seeds first admin from env and prevents duplicate bootstrap', async () => {
    const first = await seedAdminFromEnv(db, {
      username: 'OwnerAdmin',
      password: 'AdminPassword123',
      name: 'Owner Admin',
    });
    expect(first).toEqual({ created: true, username: 'owneradmin' });

    const second = await seedAdminFromEnv(db, {
      username: 'AnotherAdmin',
      password: 'AdminPassword123',
      name: 'Another',
    });
    expect(second.created).toBe(false);

    const bootstrapAgain = await requestJson('/api/auth/bootstrap-admin', {
      method: 'POST',
      body: { username: 'rogue', name: 'Rogue', password: 'Password123' },
    });
    expect(bootstrapAgain.status).toBe(409);
  });

  it('allows admin and driver login/logout and blocks driver from admin APIs', async () => {
    await seedAdminFromEnv(db, {
      username: 'admin1',
      password: 'AdminPassword123',
      name: 'Primary Admin',
    });

    const driverHash = await hashPassword('DriverPassword123');
    await db.insert(users).values({
      username: '9876543210',
      name: 'Ramesh Driver',
      passwordHash: driverHash,
      role: 'DRIVER',
      isActive: true,
    });

    // Admin login + access admin endpoints
    const adminLogin = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { username: 'admin1', password: 'AdminPassword123' },
    });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.data.user.role).toBe('ADMIN');

    const adminSettings = await requestJson('/api/admin/settings', {
      token: adminLogin.data.token,
    });
    expect(adminSettings.status).toBe(200);
    expect(adminSettings.data.settings.incompleteTripHours).toBe(12);

    const updatedSettings = await requestJson('/api/admin/settings', {
      method: 'PUT',
      token: adminLogin.data.token,
      body: { incompleteTripHours: 16, confirmDistanceKm: 600 },
    });
    expect(updatedSettings.status).toBe(200);
    expect(updatedSettings.data.settings.confirmDistanceKm).toBe(600);

    // Driver login + blocked from admin endpoints + allowed on driver endpoints
    const driverLogin = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { username: '9876543210', password: 'DriverPassword123' },
    });
    expect(driverLogin.status).toBe(200);
    expect(driverLogin.data.user.role).toBe('DRIVER');

    const driverAdminAttempt = await requestJson('/api/admin/settings', {
      token: driverLogin.data.token,
    });
    expect(driverAdminAttempt.status).toBe(403);

    const driverAdminWriteAttempt = await requestJson('/api/admin/settings', {
      method: 'PUT',
      token: driverLogin.data.token,
      body: { incompleteTripHours: 1, confirmDistanceKm: 10 },
    });
    expect(driverAdminWriteAttempt.status).toBe(403);

    const driverHome = await requestJson('/api/driver/home', {
      token: driverLogin.data.token,
    });
    expect(driverHome.status).toBe(200);
    expect(driverHome.data.settings.confirmDistanceKm).toBe(600);

    // Logout revokes session token
    const logoutRes = await requestJson('/api/auth/logout', {
      method: 'POST',
      token: driverLogin.data.token,
    });
    expect(logoutRes.status).toBe(200);

    const afterLogout = await requestJson('/api/auth/me', {
      token: driverLogin.data.token,
    });
    expect(afterLogout.status).toBe(401);
  });

  it('blocks inactive users from logging in and revokes existing sessions', async () => {
    const driverHash = await hashPassword('DriverPassword123');
    const [driver] = await db
      .insert(users)
      .values({
        username: 'inactive_driver',
        name: 'Inactive Driver',
        passwordHash: driverHash,
        role: 'DRIVER',
        isActive: false,
      })
      .returning();

    const deniedLogin = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { username: 'inactive_driver', password: 'DriverPassword123' },
    });
    expect(deniedLogin.status).toBe(403);

    // Reactivate, log in, then deactivate and verify active session is rejected
    await db.update(users).set({ isActive: true }).where(eq(users.id, driver.id));
    const okLogin = await requestJson('/api/auth/login', {
      method: 'POST',
      body: { username: 'inactive_driver', password: 'DriverPassword123' },
    });
    expect(okLogin.status).toBe(200);

    await db.update(users).set({ isActive: false }).where(eq(users.id, driver.id));
    const afterDeactivation = await requestJson('/api/auth/me', {
      token: okLogin.data.token,
    });
    expect(afterDeactivation.status).toBe(403);
  });
});
