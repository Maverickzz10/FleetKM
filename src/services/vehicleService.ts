import crypto from 'node:crypto';
import { and, asc, eq, ilike, inArray, ne, or, type SQL } from 'drizzle-orm';
import type { AppDatabase } from '../db/index.ts';
import {
  auditLogs,
  trips,
  users,
  vehicles,
  type TripStatus,
  type VehicleRecord,
} from '../db/schema.ts';
import type { CreateVehicleInput, UpdateVehicleInput } from '../shared/schemas/vehicle.ts';
import { recordAuditLog, type AuditActor } from './auditService.ts';
import { ConflictError, NotFoundError } from './errors.ts';

export interface OpenTripSummary {
  id: number;
  driverId: number;
  driverName: string;
  startKm: number;
  startTime: Date;
  purpose: string;
  status: TripStatus;
}

export interface DriverVehicleItem extends VehicleRecord {
  availabilityStatus: 'Available' | 'In use';
  openTrip: OpenTripSummary | null;
}

const QR_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export function generateVehicleQrCode(): string {
  const bytes = crypto.randomBytes(10);
  let code = 'v_';
  for (let i = 0; i < bytes.length; i += 1) {
    code += QR_ALPHABET[bytes[i] % QR_ALPHABET.length];
  }
  return code;
}

export function normalizeRegistrationNumber(registration: string): string {
  return registration.trim().replace(/\s+/g, '').toUpperCase();
}

function toVehicleAuditSnapshot(v: VehicleRecord): Record<string, unknown> {
  return {
    qrCode: v.qrCode,
    registrationNumber: v.registrationNumber,
    name: v.name,
    brand: v.brand,
    model: v.model,
    vehicleType: v.vehicleType,
    fuelType: v.fuelType,
    currentKm: v.currentKm,
    reserveCapacityLitres: v.reserveCapacityLitres,
    insuranceExpiry: v.insuranceExpiry,
    pucExpiry: v.pucExpiry,
    roadTaxExpiry: v.roadTaxExpiry,
    permitExpiry: v.permitExpiry,
    fitnessExpiry: v.fitnessExpiry,
    nextServiceKm: v.nextServiceKm,
    nextServiceDate: v.nextServiceDate,
    isActive: v.isActive,
  };
}

function isPgUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: string; cause?: { code?: string } }).code;
  const causeCode = (error as { cause?: { code?: string } }).cause?.code;
  return code === '23505' || causeCode === '23505';
}

export async function listVehicles(
  database: AppDatabase,
  options: { search?: string; status?: 'all' | 'active' | 'inactive' } = {}
): Promise<VehicleRecord[]> {
  const conditions: SQL[] = [];

  if (options.status === 'active') {
    conditions.push(eq(vehicles.isActive, true));
  } else if (options.status === 'inactive') {
    conditions.push(eq(vehicles.isActive, false));
  }

  if (options.search?.trim()) {
    const pattern = `%${options.search.trim()}%`;
    const searchCond = or(
      ilike(vehicles.registrationNumber, pattern),
      ilike(vehicles.name, pattern),
      ilike(vehicles.brand, pattern),
      ilike(vehicles.model, pattern)
    );
    if (searchCond) {
      conditions.push(searchCond);
    }
  }

  try {
    return await database
      .select()
      .from(vehicles)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(asc(vehicles.name), asc(vehicles.registrationNumber));
  } catch (error) {
    throw new Error('Failed to load vehicles.', { cause: error });
  }
}

export async function listAvailableVehiclesForDriver(
  database: AppDatabase
): Promise<DriverVehicleItem[]> {
  const activeVehicles = await listVehicles(database, { status: 'active' });
  if (activeVehicles.length === 0) return [];

  const openTrips = await database
    .select({
      id: trips.id,
      vehicleId: trips.vehicleId,
      driverId: trips.driverId,
      driverName: users.name,
      startKm: trips.startKm,
      startTime: trips.startTime,
      purpose: trips.purpose,
      status: trips.status,
    })
    .from(trips)
    .innerJoin(users, eq(trips.driverId, users.id))
    .where(inArray(trips.status, ['ACTIVE', 'AWAITING_READING']));

  const openByVehicle = new Map<number, OpenTripSummary>();
  for (const row of openTrips) {
    openByVehicle.set(row.vehicleId, {
      id: row.id,
      driverId: row.driverId,
      driverName: row.driverName,
      startKm: row.startKm,
      startTime: row.startTime,
      purpose: row.purpose,
      status: row.status,
    });
  }

  return activeVehicles.map((v) => {
    const openTrip = openByVehicle.get(v.id) ?? null;
    return {
      ...v,
      availabilityStatus: openTrip ? 'In use' : 'Available',
      openTrip,
    };
  });
}

export async function createVehicle(
  database: AppDatabase,
  actor: AuditActor,
  input: CreateVehicleInput
): Promise<VehicleRecord> {
  const normalizedReg = normalizeRegistrationNumber(input.registrationNumber);

  try {
    return await database.transaction(async (tx) => {
      const existing = await tx
        .select({ id: vehicles.id })
        .from(vehicles)
        .where(eq(vehicles.registrationNumber, normalizedReg))
        .limit(1);

      if (existing.length > 0) {
        throw new ConflictError(
          `A vehicle with registration number ${normalizedReg} already exists.`
        );
      }

      const [created] = await tx
        .insert(vehicles)
        .values({
          qrCode: generateVehicleQrCode(),
          registrationNumber: normalizedReg,
          name: input.name.trim(),
          brand: input.brand.trim(),
          model: input.model.trim(),
          vehicleType: input.vehicleType,
          fuelType: input.fuelType,
          currentKm: input.currentKm,
          reserveCapacityLitres: input.reserveCapacityLitres ?? null,
          insuranceExpiry: input.insuranceExpiry ?? null,
          pucExpiry: input.pucExpiry ?? null,
          roadTaxExpiry: input.roadTaxExpiry ?? null,
          permitExpiry: input.permitExpiry ?? null,
          fitnessExpiry: input.fitnessExpiry ?? null,
          nextServiceKm: input.nextServiceKm ?? null,
          nextServiceDate: input.nextServiceDate ?? null,
          isActive: true,
        })
        .returning();

      await recordAuditLog(tx, {
        actor,
        action: 'VEHICLE_CREATED',
        entityType: 'vehicle',
        entityId: created.id,
        entityLabel: `${created.registrationNumber} · ${created.name}`,
        oldValue: null,
        newValue: toVehicleAuditSnapshot(created),
      });

      return created;
    });
  } catch (error) {
    if (error instanceof ConflictError) throw error;
    if (isPgUniqueViolation(error)) {
      throw new ConflictError(
        `A vehicle with registration number ${normalizedReg} already exists.`
      );
    }
    throw new Error('Failed to create vehicle.', { cause: error });
  }
}

export async function updateVehicle(
  database: AppDatabase,
  actor: AuditActor,
  vehicleId: number,
  input: UpdateVehicleInput
): Promise<VehicleRecord> {
  const normalizedReg = normalizeRegistrationNumber(input.registrationNumber);

  try {
    return await database.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(vehicles)
        .where(eq(vehicles.id, vehicleId))
        .limit(1);

      if (!existing) {
        throw new NotFoundError('Vehicle not found.');
      }

      const duplicate = await tx
        .select({ id: vehicles.id })
        .from(vehicles)
        .where(and(eq(vehicles.registrationNumber, normalizedReg), ne(vehicles.id, vehicleId)))
        .limit(1);

      if (duplicate.length > 0) {
        throw new ConflictError(
          `Another vehicle already uses registration number ${normalizedReg}.`
        );
      }

      const [updated] = await tx
        .update(vehicles)
        .set({
          registrationNumber: normalizedReg,
          name: input.name.trim(),
          brand: input.brand.trim(),
          model: input.model.trim(),
          vehicleType: input.vehicleType,
          fuelType: input.fuelType,
          currentKm: input.currentKm,
          reserveCapacityLitres: input.reserveCapacityLitres ?? null,
          insuranceExpiry: input.insuranceExpiry ?? null,
          pucExpiry: input.pucExpiry ?? null,
          roadTaxExpiry: input.roadTaxExpiry ?? null,
          permitExpiry: input.permitExpiry ?? null,
          fitnessExpiry: input.fitnessExpiry ?? null,
          nextServiceKm: input.nextServiceKm ?? null,
          nextServiceDate: input.nextServiceDate ?? null,
          updatedAt: new Date(),
        })
        .where(eq(vehicles.id, vehicleId))
        .returning();

      await recordAuditLog(tx, {
        actor,
        action: 'VEHICLE_UPDATED',
        entityType: 'vehicle',
        entityId: updated.id,
        entityLabel: `${updated.registrationNumber} · ${updated.name}`,
        oldValue: toVehicleAuditSnapshot(existing),
        newValue: toVehicleAuditSnapshot(updated),
        reason: input.reason ?? null,
      });

      return updated;
    });
  } catch (error) {
    if (error instanceof ConflictError || error instanceof NotFoundError) throw error;
    if (isPgUniqueViolation(error)) {
      throw new ConflictError(
        `Another vehicle already uses registration number ${normalizedReg}.`
      );
    }
    throw new Error('Failed to update vehicle.', { cause: error });
  }
}

export async function setVehicleStatus(
  database: AppDatabase,
  actor: AuditActor,
  vehicleId: number,
  isActive: boolean,
  reason?: string
): Promise<VehicleRecord> {
  return await database.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(vehicles)
      .where(eq(vehicles.id, vehicleId))
      .limit(1);

    if (!existing) {
      throw new NotFoundError('Vehicle not found.');
    }

    if (existing.isActive === isActive) {
      return existing;
    }

    const [updated] = await tx
      .update(vehicles)
      .set({ isActive, updatedAt: new Date() })
      .where(eq(vehicles.id, vehicleId))
      .returning();

    await recordAuditLog(tx, {
      actor,
      action: isActive ? 'VEHICLE_REACTIVATED' : 'VEHICLE_DEACTIVATED',
      entityType: 'vehicle',
      entityId: updated.id,
      entityLabel: `${updated.registrationNumber} · ${updated.name}`,
      oldValue: { isActive: existing.isActive },
      newValue: { isActive: updated.isActive },
      reason: reason ?? null,
    });

    return updated;
  });
}

export async function deleteVehicleIfNoHistory(
  database: AppDatabase,
  vehicleId: number
): Promise<void> {
  await database.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(vehicles)
      .where(eq(vehicles.id, vehicleId))
      .limit(1);

    if (!existing) {
      throw new NotFoundError('Vehicle not found.');
    }

    const [tripHistory, auditHistory] = await Promise.all([
      tx.select({ id: trips.id }).from(trips).where(eq(trips.vehicleId, vehicleId)).limit(1),
      tx
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(and(eq(auditLogs.entityType, 'vehicle'), eq(auditLogs.entityId, String(vehicleId))))
        .limit(1),
    ]);

    if (tripHistory.length > 0 || auditHistory.length > 0) {
      throw new ConflictError(
        'Vehicles with history cannot be permanently deleted. Deactivate the vehicle instead.'
      );
    }

    await tx.delete(vehicles).where(eq(vehicles.id, vehicleId));
  });
}

export async function regenerateVehicleQrCode(
  database: AppDatabase,
  actor: AuditActor,
  vehicleId: number,
  reason?: string
): Promise<VehicleRecord> {
  return await database.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(vehicles)
      .where(eq(vehicles.id, vehicleId))
      .limit(1);

    if (!existing) {
      throw new NotFoundError('Vehicle not found.');
    }

    const nextQrCode = generateVehicleQrCode();
    const [updated] = await tx
      .update(vehicles)
      .set({ qrCode: nextQrCode, updatedAt: new Date() })
      .where(eq(vehicles.id, vehicleId))
      .returning();

    await recordAuditLog(tx, {
      actor,
      action: 'VEHICLE_QR_REGENERATED',
      entityType: 'vehicle',
      entityId: updated.id,
      entityLabel: `${updated.registrationNumber} · ${updated.name}`,
      oldValue: { qrCode: existing.qrCode },
      newValue: { qrCode: updated.qrCode },
      reason: reason?.trim() || 'Regenerated vehicle QR label code',
    });

    return updated;
  });
}
