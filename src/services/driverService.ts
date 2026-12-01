import { and, asc, eq, ilike, ne, or, type SQL } from 'drizzle-orm';
import type { AppDatabase } from '../db/index.ts';
import { auditLogs, sessions, trips, users, type UserRecord } from '../db/schema.ts';
import type { CreateDriverInput, UpdateDriverInput } from '../shared/schemas/driver.ts';
import { recordAuditLog, type AuditActor } from './auditService.ts';
import { normalizeUsername, toSafeUser, type SafeUser } from './authService.ts';
import { ConflictError, NotFoundError } from './errors.ts';
import { hashPassword } from './password.ts';

function toUserAuditSnapshot(u: UserRecord): Record<string, unknown> {
  return {
    username: u.username,
    name: u.name,
    role: u.role,
    isActive: u.isActive,
    licenceExpiry: u.licenceExpiry,
  };
}

export async function listDrivers(
  database: AppDatabase,
  options: { search?: string; status?: 'all' | 'active' | 'inactive' } = {}
): Promise<SafeUser[]> {
  const conditions: SQL[] = [eq(users.role, 'DRIVER')];

  if (options.status === 'active') {
    conditions.push(eq(users.isActive, true));
  } else if (options.status === 'inactive') {
    conditions.push(eq(users.isActive, false));
  }

  if (options.search?.trim()) {
    const pattern = `%${options.search.trim()}%`;
    const searchCond = or(ilike(users.username, pattern), ilike(users.name, pattern));
    if (searchCond) {
      conditions.push(searchCond);
    }
  }

  try {
    const rows = await database
      .select()
      .from(users)
      .where(and(...conditions))
      .orderBy(asc(users.name), asc(users.username));
    return rows.map(toSafeUser);
  } catch (error) {
    throw new Error('Failed to load drivers.', { cause: error });
  }
}

export async function createDriver(
  database: AppDatabase,
  actor: AuditActor,
  input: CreateDriverInput
): Promise<SafeUser> {
  const normalized = normalizeUsername(input.username);
  const passwordHash = await hashPassword(input.password);

  return await database.transaction(async (tx) => {
    const existing = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, normalized))
      .limit(1);

    if (existing.length > 0) {
      throw new ConflictError(`Username "${normalized}" is already in use.`);
    }

    const [created] = await tx
      .insert(users)
      .values({
        username: normalized,
        name: input.name.trim(),
        passwordHash,
        role: 'DRIVER',
        isActive: true,
        licenceExpiry: input.licenceExpiry ?? null,
      })
      .returning();

    await recordAuditLog(tx, {
      actor,
      action: 'DRIVER_CREATED',
      entityType: 'user',
      entityId: created.id,
      entityLabel: `${created.username} (${created.name})`,
      oldValue: null,
      newValue: toUserAuditSnapshot(created),
    });

    return toSafeUser(created);
  });
}

export async function updateDriver(
  database: AppDatabase,
  actor: AuditActor,
  driverId: number,
  input: UpdateDriverInput
): Promise<SafeUser> {
  const normalized = normalizeUsername(input.username);

  return await database.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(users)
      .where(and(eq(users.id, driverId), eq(users.role, 'DRIVER')))
      .limit(1);

    if (!existing) {
      throw new NotFoundError('Driver account not found.');
    }

    const duplicate = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.username, normalized), ne(users.id, driverId)))
      .limit(1);

    if (duplicate.length > 0) {
      throw new ConflictError(`Username "${normalized}" is already assigned to another user.`);
    }

    const [updated] = await tx
      .update(users)
      .set({
        username: normalized,
        name: input.name.trim(),
        licenceExpiry: input.licenceExpiry ?? null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, driverId))
      .returning();

    await recordAuditLog(tx, {
      actor,
      action: 'DRIVER_UPDATED',
      entityType: 'user',
      entityId: updated.id,
      entityLabel: `${updated.username} (${updated.name})`,
      oldValue: toUserAuditSnapshot(existing),
      newValue: toUserAuditSnapshot(updated),
      reason: input.reason ?? null,
    });

    return toSafeUser(updated);
  });
}

export async function resetDriverPassword(
  database: AppDatabase,
  actor: AuditActor,
  driverId: number,
  newPassword: string,
  reason?: string
): Promise<void> {
  const newHash = await hashPassword(newPassword);

  await database.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(users)
      .where(and(eq(users.id, driverId), eq(users.role, 'DRIVER')))
      .limit(1);

    if (!existing) {
      throw new NotFoundError('Driver account not found.');
    }

    await tx
      .update(users)
      .set({
        passwordHash: newHash,
        updatedAt: new Date(),
      })
      .where(eq(users.id, driverId));

    await tx.delete(sessions).where(eq(sessions.userId, driverId));

    // Never log passwords or password hashes in audit logs.
    await recordAuditLog(tx, {
      actor,
      action: 'DRIVER_PASSWORD_RESET',
      entityType: 'user',
      entityId: existing.id,
      entityLabel: `${existing.username} (${existing.name})`,
      oldValue: { sessionsCleared: true },
      newValue: { passwordUpdated: true },
      reason: reason ?? null,
    });
  });
}

export async function setDriverStatus(
  database: AppDatabase,
  actor: AuditActor,
  driverId: number,
  isActive: boolean,
  reason?: string
): Promise<SafeUser> {
  return await database.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(users)
      .where(and(eq(users.id, driverId), eq(users.role, 'DRIVER')))
      .limit(1);

    if (!existing) {
      throw new NotFoundError('Driver account not found.');
    }

    if (existing.isActive === isActive) {
      return toSafeUser(existing);
    }

    const [updated] = await tx
      .update(users)
      .set({
        isActive,
        updatedAt: new Date(),
      })
      .where(eq(users.id, driverId))
      .returning();

    let revokedSessions = false;
    if (!isActive) {
      await tx.delete(sessions).where(eq(sessions.userId, driverId));
      revokedSessions = true;
    }

    await recordAuditLog(tx, {
      actor,
      action: isActive ? 'DRIVER_REACTIVATED' : 'DRIVER_DEACTIVATED',
      entityType: 'user',
      entityId: updated.id,
      entityLabel: `${updated.username} (${updated.name})`,
      oldValue: { isActive: existing.isActive },
      newValue: { isActive: updated.isActive, sessionsRevoked: revokedSessions },
      reason: reason ?? null,
    });

    return toSafeUser(updated);
  });
}

export async function deleteUserIfNoHistory(
  database: AppDatabase,
  userId: number
): Promise<void> {
  await database.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(users)
      .where(and(eq(users.id, userId), eq(users.role, 'DRIVER')))
      .limit(1);

    if (!existing) {
      throw new NotFoundError('Driver account not found.');
    }

    const [tripHistory, auditHistory] = await Promise.all([
      tx
        .select({ id: trips.id })
        .from(trips)
        .where(or(eq(trips.driverId, userId), eq(trips.closedByUserId, userId)))
        .limit(1),
      tx
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(
          or(
            eq(auditLogs.actorUserId, userId),
            and(eq(auditLogs.entityType, 'user'), eq(auditLogs.entityId, String(userId)))
          )
        )
        .limit(1),
    ]);

    if (tripHistory.length > 0 || auditHistory.length > 0) {
      throw new ConflictError(
        'Users with history cannot be permanently deleted. Deactivate the account instead.'
      );
    }

    await tx.delete(users).where(eq(users.id, userId));
  });
}
