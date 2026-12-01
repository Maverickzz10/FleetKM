import { and, asc, count, desc, eq, gte, inArray, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import type { AppDatabase } from '../db/index.ts';
import { kolkataEndOfDayUtc, kolkataStartOfDayUtc } from '../lib/dateTime.ts';
import {
  correctionRequests,
  trips,
  users,
  vehicles,
  type CorrectionRequestRecord,
  type TripRecord,
  type TripStatus,
  type UserRole,
} from '../db/schema.ts';
import type {
  AcknowledgeEstimatedTripInput,
  AdminCloseTripInput,
  AdminCorrectTripInput,
  AdminCorrectTripPreviewInput,
  CloseAwaitingAndStartInput,
  CreateCorrectionRequestInput,
  EndTripInput,
  ReviewCorrectionRequestInput,
  StartTripInput,
  TakeoverTripInput,
} from '../shared/schemas/trip.ts';
import { recordAuditLog } from './auditService.ts';
import {
  ConfirmationRequiredError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from './errors.ts';
import {
  assertPhotoOwnedByActor,
  readStoredPhotoForAuthorizedUser,
  verifyStoredPhotoExists,
} from './photoStorageService.ts';
import { getSettings } from './settingsService.ts';
import { listAvailableVehiclesForDriver, type DriverVehicleItem } from './vehicleService.ts';

export interface TripActor {
  id: number;
  username: string;
  role: UserRole;
}

export interface TripWithRelations extends TripRecord {
  unassignedAfterKm: number;
  vehicleRegistration: string;
  vehicleName: string;
  vehicleCurrentKm: number;
  driverName: string;
  driverUsername: string;
  closedByName: string | null;
  hasPhoto: boolean;
  isOverdueIncomplete: boolean;
}

export interface CorrectionRequestWithRelations extends CorrectionRequestRecord {
  vehicleId: number;
  vehicleRegistration: string;
  vehicleName: string;
  tripStartKm: number;
  tripEndKm: number | null;
  tripNextStartKm: number | null;
  requestedByName: string;
  requestedByUsername: string;
  reviewedByName: string | null;
}

export interface AdminCorrectionPreviewTrip {
  tripId: number;
  relation: 'previous' | 'target' | 'next';
  driverName: string;
  status: TripStatus;
  purpose: string;
  oldStartKm: number;
  newStartKm: number;
  oldEndKm: number | null;
  newEndKm: number | null;
  oldDistance: number | null;
  newDistance: number | null;
  oldUnassignedAfterKm: number;
  newUnassignedAfterKm: number;
  changed: boolean;
}

export interface AdminCorrectionPreview {
  valid: boolean;
  errors: string[];
  warnings: string[];
  vehicleRegistration: string;
  vehicleName: string;
  vehicleOldCurrentKm: number;
  vehicleNewCurrentKm: number;
  affectedTrips: AdminCorrectionPreviewTrip[];
}

function getPgConstraintInfo(error: unknown): { code?: string; constraint?: string } {
  if (!error || typeof error !== 'object') return {};
  const err = error as {
    code?: string;
    constraint?: string;
    cause?: { code?: string; constraint?: string };
  };
  return {
    code: err.code ?? err.cause?.code,
    constraint: err.constraint ?? err.cause?.constraint,
  };
}

function toTripAuditSnapshot(t: TripRecord): Record<string, unknown> {
  return {
    vehicleId: t.vehicleId,
    driverId: t.driverId,
    startKm: t.startKm,
    endKm: t.endKm,
    distance: t.distance,
    gapBeforeKm: t.gapBeforeKm,
    status: t.status,
    purpose: t.purpose,
    isEstimated: t.isEstimated,
    needsReview: t.needsReview,
    closureType: t.closureType,
    closureReason: t.closureReason,
    driverAckStatus: t.driverAckStatus,
    nextTripId: t.nextTripId,
    hasTakeoverPhoto: Boolean(t.takeoverPhotoPath),
    hasClosurePhoto: Boolean(t.closurePhotoPath),
  };
}

function computeIsOverdueIncomplete(trip: TripRecord, incompleteTripHours: number): boolean {
  if (trip.status !== 'ACTIVE' && trip.status !== 'AWAITING_READING') {
    return false;
  }
  const ageMs = Date.now() - new Date(trip.startTime).getTime();
  return ageMs >= incompleteTripHours * 3600 * 1000;
}

function getTripMinimumValidEndKm(trip: TripRecord): number {
  return trip.startKm;
}

export async function hydrateTrips(
  database: AppDatabase,
  rows: Array<{
    trip: TripRecord;
    vehicleRegistration: string;
    vehicleName: string;
    vehicleCurrentKm: number;
    driverName: string;
    driverUsername: string;
  }>,
  incompleteTripHours: number
): Promise<TripWithRelations[]> {
  if (rows.length === 0) return [];

  const closerIds = Array.from(
    new Set(rows.map((r) => r.trip.closedByUserId).filter((id): id is number => id !== null))
  );
  const vehicleIds = Array.from(new Set(rows.map((r) => r.trip.vehicleId)));

  const [closerRows, vehicleTripSeq] = await Promise.all([
    closerIds.length > 0
      ? database
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, closerIds))
      : Promise.resolve([]),
    vehicleIds.length > 0
      ? database
          .select({
            id: trips.id,
            vehicleId: trips.vehicleId,
            startKm: trips.startKm,
            endKm: trips.endKm,
            startTime: trips.startTime,
          })
          .from(trips)
          .where(and(inArray(trips.vehicleId, vehicleIds), ne(trips.status, 'CANCELLED')))
          .orderBy(asc(trips.startTime), asc(trips.id))
      : Promise.resolve([]),
  ]);

  const closerMap = new Map<number, string>(closerRows.map((c) => [c.id, c.name]));

  // Build ordered trip adjacency per vehicle so unassigned/unlogged distances are always derived dynamically
  const seqByVehicle = new Map<
    number,
    Array<{ id: number; startKm: number; endKm: number | null }>
  >();
  for (const vt of vehicleTripSeq) {
    const arr = seqByVehicle.get(vt.vehicleId) ?? [];
    arr.push({ id: vt.id, startKm: vt.startKm, endKm: vt.endKm });
    seqByVehicle.set(vt.vehicleId, arr);
  }

  return rows.map((row) => {
    const seq = seqByVehicle.get(row.trip.vehicleId) ?? [];
    const idx = row.trip.status === 'CANCELLED' ? -1 : seq.findIndex((t) => t.id === row.trip.id);
    const prevTrip = idx > 0 ? seq[idx - 1] : null;
    const nextTrip = idx >= 0 && idx + 1 < seq.length ? seq[idx + 1] : null;

    const computedGapBeforeKm =
      prevTrip && prevTrip.endKm !== null
        ? Math.max(0, row.trip.startKm - prevTrip.endKm)
        : row.trip.gapBeforeKm;

    const computedUnassignedAfterKm =
      nextTrip && row.trip.endKm !== null
        ? Math.max(0, nextTrip.startKm - row.trip.endKm)
        : 0;

    return {
      ...row.trip,
      gapBeforeKm: computedGapBeforeKm,
      unassignedAfterKm: computedUnassignedAfterKm,
      vehicleRegistration: row.vehicleRegistration,
      vehicleName: row.vehicleName,
      vehicleCurrentKm: row.vehicleCurrentKm,
      driverName: row.driverName,
      driverUsername: row.driverUsername,
      closedByName:
        row.trip.closedByUserId !== null ? closerMap.get(row.trip.closedByUserId) ?? null : null,
      hasPhoto: Boolean(row.trip.takeoverPhotoPath || row.trip.closurePhotoPath),
      isOverdueIncomplete: computeIsOverdueIncomplete(row.trip, incompleteTripHours),
    };
  });
}

async function getTripWithRelationsById(
  database: AppDatabase,
  tripId: number
): Promise<TripWithRelations | null> {
  const [rows, appSettings] = await Promise.all([
    database
      .select({
        trip: trips,
        vehicleRegistration: vehicles.registrationNumber,
        vehicleName: vehicles.name,
        vehicleCurrentKm: vehicles.currentKm,
        driverName: users.name,
        driverUsername: users.username,
      })
      .from(trips)
      .innerJoin(vehicles, eq(trips.vehicleId, vehicles.id))
      .innerJoin(users, eq(trips.driverId, users.id))
      .where(eq(trips.id, tripId))
      .limit(1),
    getSettings(database),
  ]);

  if (rows.length === 0) return null;
  const hydrated = await hydrateTrips(database, rows, appSettings.incompleteTripHours);
  return hydrated[0] ?? null;
}

export async function startTrip(
  database: AppDatabase,
  actor: TripActor,
  input: StartTripInput
): Promise<{ trip: TripWithRelations; idempotentReplay: boolean }> {
  const clientRequestId = input.clientRequestId?.trim() || null;

  if (clientRequestId) {
    const [existingByReq] = await database
      .select()
      .from(trips)
      .where(eq(trips.clientRequestId, clientRequestId))
      .limit(1);

    if (existingByReq) {
      if (existingByReq.driverId !== actor.id) {
        throw new ConflictError('Duplicate request ID belongs to another user.');
      }
      const hydrated = await getTripWithRelationsById(database, existingByReq.id);
      if (hydrated) {
        return { trip: hydrated, idempotentReplay: true };
      }
    }
  }

  const appSettings = await getSettings(database);

  let createdTripId: number;
  let replayTripId: number | null = null;
  try {
    createdTripId = await database.transaction(async (tx) => {
      const [vehicle] = await tx
        .select()
        .from(vehicles)
        .where(eq(vehicles.id, input.vehicleId))
        .for('update');

      if (!vehicle) {
        throw new NotFoundError('Vehicle not found.');
      }

      if (clientRequestId) {
        const [existingInTx] = await tx
          .select({ id: trips.id, driverId: trips.driverId })
          .from(trips)
          .where(eq(trips.clientRequestId, clientRequestId))
          .limit(1);

        if (existingInTx) {
          if (existingInTx.driverId !== actor.id) {
            throw new ConflictError('Duplicate request ID belongs to another user.');
          }
          replayTripId = existingInTx.id;
          return existingInTx.id;
        }
      }

      if (!vehicle.isActive) {
        throw new ConflictError(
          `Vehicle ${vehicle.registrationNumber} is inactive and cannot be used for trips.`
        );
      }

      const [openVehicleTrip] = await tx
        .select({
          id: trips.id,
          driverId: trips.driverId,
          status: trips.status,
          driverName: users.name,
        })
        .from(trips)
        .innerJoin(users, eq(trips.driverId, users.id))
        .where(
          and(
            eq(trips.vehicleId, input.vehicleId),
            inArray(trips.status, ['ACTIVE', 'AWAITING_READING'])
          )
        )
        .limit(1);

      if (openVehicleTrip) {
        throw new ConflictError(
          `Vehicle ${vehicle.registrationNumber} already has an open trip (${openVehicleTrip.status === 'AWAITING_READING' ? 'awaiting reading' : 'in use'} by ${openVehicleTrip.driverName}). Use take over to close it and start yours.`
        );
      }

      const [driverActiveTrip] = await tx
        .select({ id: trips.id })
        .from(trips)
        .where(and(eq(trips.driverId, actor.id), eq(trips.status, 'ACTIVE')))
        .limit(1);

      if (driverActiveTrip) {
        throw new ConflictError(
          'You already have an active trip. End or cancel it before starting another.'
        );
      }

      const [maxNonCancelled] = await tx
        .select({
          maxKm: sql<number>`COALESCE(MAX(GREATEST(${trips.startKm}, COALESCE(${trips.endKm}, ${trips.startKm}))), 0)`,
        })
        .from(trips)
        .where(and(eq(trips.vehicleId, input.vehicleId), ne(trips.status, 'CANCELLED')));

      const latestValidKm = Math.max(vehicle.currentKm, Number(maxNonCancelled?.maxKm ?? 0));

      if (input.startKm < latestValidKm) {
        throw new ValidationError(
          `Start reading (${input.startKm.toLocaleString('en-IN')} km) cannot be lower than the vehicle's latest valid reading (${latestValidKm.toLocaleString('en-IN')} km).`
        );
      }

      const gapBeforeKm = input.startKm - latestValidKm;
      const exceedsGapLimit = gapBeforeKm > appSettings.confirmDistanceKm;

      if (exceedsGapLimit && !input.confirmLargeGap) {
        throw new ConfirmationRequiredError(
          `Unlogged gap of ${gapBeforeKm.toLocaleString('en-IN')} km exceeds the ${appSettings.confirmDistanceKm.toLocaleString('en-IN')} km confirmation limit. Confirm to proceed.`,
          {
            kind: 'GAP',
            gapBeforeKm,
            thresholdKm: appSettings.confirmDistanceKm,
          }
        );
      }

      const now = new Date();
      const [inserted] = await tx
        .insert(trips)
        .values({
          vehicleId: vehicle.id,
          driverId: actor.id,
          startKm: input.startKm,
          gapBeforeKm,
          startTime: now,
          purpose: input.purpose.trim(),
          status: 'ACTIVE',
          needsReview: exceedsGapLimit,
          clientRequestId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      await tx
        .update(vehicles)
        .set({
          currentKm: input.startKm,
          updatedAt: now,
        })
        .where(eq(vehicles.id, vehicle.id));

      await recordAuditLog(tx, {
        actor: { id: actor.id, username: actor.username },
        action: 'TRIP_STARTED',
        entityType: 'trip',
        entityId: inserted.id,
        entityLabel: `${vehicle.registrationNumber} · Trip #${inserted.id}`,
        oldValue: { vehicleCurrentKm: vehicle.currentKm },
        newValue: {
          ...toTripAuditSnapshot(inserted),
          vehicleCurrentKm: input.startKm,
        },
      });

      return inserted.id;
    });
  } catch (error) {
    const pgInfo = getPgConstraintInfo(error);
    if (pgInfo.code === '23505') {
      if (pgInfo.constraint === 'trips_client_request_id_unique' && clientRequestId) {
        const [replayed] = await database
          .select()
          .from(trips)
          .where(eq(trips.clientRequestId, clientRequestId))
          .limit(1);
        if (replayed && replayed.driverId === actor.id) {
          const hydrated = await getTripWithRelationsById(database, replayed.id);
          if (hydrated) return { trip: hydrated, idempotentReplay: true };
        }
      }
      if (pgInfo.constraint === 'one_open_trip_per_vehicle') {
        throw new ConflictError(
          'This vehicle already has an open trip started just moments ago.'
        );
      }
      if (pgInfo.constraint === 'one_active_trip_per_driver') {
        throw new ConflictError(
          'You already have an active trip. End or cancel it before starting another.'
        );
      }
    }
    throw error;
  }

  const hydrated = await getTripWithRelationsById(database, createdTripId);
  if (!hydrated) {
    throw new Error('Created trip could not be loaded.');
  }
  return { trip: hydrated, idempotentReplay: replayTripId !== null };
}

export async function endTrip(
  database: AppDatabase,
  actor: TripActor,
  tripId: number,
  input: EndTripInput
): Promise<{ trip: TripWithRelations; idempotentReplay: boolean }> {
  const appSettings = await getSettings(database);

  const result = await database.transaction(async (tx) => {
    const [trip] = await tx.select().from(trips).where(eq(trips.id, tripId)).for('update');

    if (!trip) {
      throw new NotFoundError('Trip not found.');
    }

    if (trip.driverId !== actor.id) {
      throw new ForbiddenError('You can only end your own trip.');
    }

    if (trip.status === 'COMPLETED' && trip.endKm === input.endKm) {
      return { idempotentReplay: true };
    }

    if (trip.status !== 'ACTIVE' && trip.status !== 'AWAITING_READING') {
      throw new ConflictError(`This trip is already ${trip.status.toLowerCase()}.`);
    }

    const [vehicle] = await tx
      .select()
      .from(vehicles)
      .where(eq(vehicles.id, trip.vehicleId))
      .for('update');

    if (!vehicle) {
      throw new NotFoundError('Associated vehicle not found.');
    }

    if (input.endKm < trip.startKm) {
      throw new ValidationError(
        `Ending reading (${input.endKm.toLocaleString('en-IN')} km) cannot be lower than starting reading (${trip.startKm.toLocaleString('en-IN')} km).`
      );
    }

    const distance = input.endKm - trip.startKm;
    const exceedsDistanceLimit = distance > appSettings.confirmDistanceKm;

    if (exceedsDistanceLimit && !input.confirmLargeDistance) {
      throw new ConfirmationRequiredError(
        `Trip distance of ${distance.toLocaleString('en-IN')} km exceeds the ${appSettings.confirmDistanceKm.toLocaleString('en-IN')} km confirmation limit. Confirm to proceed.`,
        {
          kind: 'DISTANCE',
          distance,
          thresholdKm: appSettings.confirmDistanceKm,
        }
      );
    }

    const now = new Date();
    const isEstimated =
      trip.status === 'AWAITING_READING' ? !(input.confirmedAtActualEnd ?? false) : false;
    const confirmedAt = isEstimated ? null : now;

    const [updated] = await tx
      .update(trips)
      .set({
        endKm: input.endKm,
        distance,
        endTime: now,
        confirmedAt,
        status: 'COMPLETED',
        closedByUserId: actor.id,
        closureType: 'ORIGINAL_DRIVER',
        isEstimated,
        driverAckStatus: isEstimated ? null : 'CONFIRMED',
        driverAckAt: isEstimated ? null : now,
        needsReview: trip.needsReview || exceedsDistanceLimit,
        updatedAt: now,
      })
      .where(eq(trips.id, tripId))
      .returning();

    await tx
      .update(vehicles)
      .set({
        currentKm: Math.max(vehicle.currentKm, input.endKm),
        updatedAt: now,
      })
      .where(eq(vehicles.id, vehicle.id));

    await recordAuditLog(tx, {
      actor: { id: actor.id, username: actor.username },
      action: 'TRIP_COMPLETED',
      entityType: 'trip',
      entityId: updated.id,
      entityLabel: `${vehicle.registrationNumber} · Trip #${updated.id}`,
      oldValue: {
        status: trip.status,
        startKm: trip.startKm,
        vehicleCurrentKm: vehicle.currentKm,
      },
      newValue: {
        ...toTripAuditSnapshot(updated),
        vehicleCurrentKm: Math.max(vehicle.currentKm, input.endKm),
      },
    });

    return { idempotentReplay: false };
  });

  const hydrated = await getTripWithRelationsById(database, tripId);
  if (!hydrated) {
    throw new NotFoundError('Trip not found.');
  }
  return { trip: hydrated, idempotentReplay: result.idempotentReplay };
}

export async function markTripAwaitingReading(
  database: AppDatabase,
  actor: TripActor,
  tripId: number,
  reason?: string
): Promise<TripWithRelations> {
  await database.transaction(async (tx) => {
    const [trip] = await tx.select().from(trips).where(eq(trips.id, tripId)).for('update');

    if (!trip) {
      throw new NotFoundError('Trip not found.');
    }

    if (trip.driverId !== actor.id) {
      throw new ForbiddenError('You can only update your own active trip.');
    }

    if (trip.status === 'AWAITING_READING') {
      return;
    }

    if (trip.status !== 'ACTIVE') {
      throw new ConflictError('Only an active trip can be marked as awaiting reading.');
    }

    const [vehicle] = await tx
      .select()
      .from(vehicles)
      .where(eq(vehicles.id, trip.vehicleId))
      .limit(1);

    const now = new Date();
    const [updated] = await tx
      .update(trips)
      .set({
        status: 'AWAITING_READING',
        closureReason: reason?.trim() || null,
        updatedAt: now,
      })
      .where(eq(trips.id, tripId))
      .returning();

    await recordAuditLog(tx, {
      actor: { id: actor.id, username: actor.username },
      action: 'TRIP_AWAITING_READING',
      entityType: 'trip',
      entityId: updated.id,
      entityLabel: `${vehicle?.registrationNumber ?? 'Vehicle'} · Trip #${updated.id}`,
      oldValue: { status: trip.status },
      newValue: { status: updated.status },
      reason: reason?.trim() || null,
    });
  });

  const hydrated = await getTripWithRelationsById(database, tripId);
  if (!hydrated) throw new NotFoundError('Trip not found.');
  return hydrated;
}

export async function cancelTrip(
  database: AppDatabase,
  actor: TripActor,
  tripId: number,
  reason: string
): Promise<TripWithRelations> {
  await database.transaction(async (tx) => {
    const [trip] = await tx.select().from(trips).where(eq(trips.id, tripId)).for('update');

    if (!trip) {
      throw new NotFoundError('Trip not found.');
    }

    if (actor.role !== 'ADMIN' && trip.driverId !== actor.id) {
      throw new ForbiddenError('You can only cancel your own open trip.');
    }

    if (trip.status !== 'ACTIVE' && trip.status !== 'AWAITING_READING') {
      throw new ConflictError(`Cannot cancel a trip that is already ${trip.status.toLowerCase()}.`);
    }

    const [vehicle] = await tx
      .select()
      .from(vehicles)
      .where(eq(vehicles.id, trip.vehicleId))
      .for('update');

    if (!vehicle) {
      throw new NotFoundError('Associated vehicle not found.');
    }

    const now = new Date();
    const restoredVehicleKm = Math.max(0, trip.startKm - trip.gapBeforeKm);

    const [updated] = await tx
      .update(trips)
      .set({
        status: 'CANCELLED',
        endTime: now,
        closedByUserId: actor.id,
        closureType: actor.role === 'ADMIN' ? 'ADMIN' : 'ORIGINAL_DRIVER',
        closureReason: reason.trim(),
        updatedAt: now,
      })
      .where(eq(trips.id, tripId))
      .returning();

    if (vehicle.currentKm === trip.startKm) {
      await tx
        .update(vehicles)
        .set({
          currentKm: restoredVehicleKm,
          updatedAt: now,
        })
        .where(eq(vehicles.id, vehicle.id));
    }

    await recordAuditLog(tx, {
      actor: { id: actor.id, username: actor.username },
      action: 'TRIP_CANCELLED',
      entityType: 'trip',
      entityId: updated.id,
      entityLabel: `${vehicle.registrationNumber} · Trip #${updated.id}`,
      oldValue: {
        status: trip.status,
        startKm: trip.startKm,
        vehicleCurrentKm: vehicle.currentKm,
      },
      newValue: {
        status: 'CANCELLED',
        vehicleCurrentKm:
          vehicle.currentKm === trip.startKm ? restoredVehicleKm : vehicle.currentKm,
      },
      reason: reason.trim(),
    });
  });

  const hydrated = await getTripWithRelationsById(database, tripId);
  if (!hydrated) throw new NotFoundError('Trip not found.');
  return hydrated;
}

export async function takeoverTrip(
  database: AppDatabase,
  actor: TripActor,
  openTripId: number,
  input: TakeoverTripInput,
  photoRoot?: string
): Promise<{
  closedTrip: TripWithRelations;
  newTrip: TripWithRelations;
  idempotentReplay: boolean;
}> {
  const clientRequestId = input.clientRequestId?.trim() || null;

  if (clientRequestId) {
    const [existingByReq] = await database
      .select()
      .from(trips)
      .where(eq(trips.clientRequestId, clientRequestId))
      .limit(1);

    if (existingByReq) {
      if (existingByReq.driverId !== actor.id) {
        throw new ConflictError('Duplicate request ID belongs to another user.');
      }
      const [closedTrip, newTrip] = await Promise.all([
        getTripWithRelationsById(database, openTripId),
        getTripWithRelationsById(database, existingByReq.id),
      ]);
      if (closedTrip && newTrip) {
        return { closedTrip, newTrip, idempotentReplay: true };
      }
    }
  }

  assertPhotoOwnedByActor(input.photoPath, actor.id);
  await verifyStoredPhotoExists(input.photoPath, photoRoot);

  const appSettings = await getSettings(database);

  let createdNewTripId: number;
  let replayTripId: number | null = null;

  try {
    createdNewTripId = await database.transaction(async (tx) => {
      const [openTrip] = await tx
        .select()
        .from(trips)
        .where(eq(trips.id, openTripId))
        .for('update');

      if (!openTrip) {
        throw new NotFoundError('Open trip not found.');
      }

      const [vehicle] = await tx
        .select()
        .from(vehicles)
        .where(eq(vehicles.id, openTrip.vehicleId))
        .for('update');

      if (!vehicle) {
        throw new NotFoundError('Associated vehicle not found.');
      }

      if (clientRequestId) {
        const [existingInTx] = await tx
          .select({ id: trips.id, driverId: trips.driverId })
          .from(trips)
          .where(eq(trips.clientRequestId, clientRequestId))
          .limit(1);

        if (existingInTx) {
          if (existingInTx.driverId !== actor.id) {
            throw new ConflictError('Duplicate request ID belongs to another user.');
          }
          replayTripId = existingInTx.id;
          return existingInTx.id;
        }
      }

      if (!vehicle.isActive) {
        throw new ConflictError(`Vehicle ${vehicle.registrationNumber} is inactive.`);
      }

      if (openTrip.status !== 'ACTIVE' && openTrip.status !== 'AWAITING_READING') {
        throw new ConflictError(
          'This trip has already been closed or taken over by another driver.'
        );
      }

      if (openTrip.driverId === actor.id) {
        throw new ConflictError(
          openTrip.status === 'AWAITING_READING'
            ? 'Use Close & Start New Trip for your own Awaiting Reading trip.'
            : 'You already own this active trip.'
        );
      }

      const [driverActiveTrip] = await tx
        .select({ id: trips.id })
        .from(trips)
        .where(and(eq(trips.driverId, actor.id), eq(trips.status, 'ACTIVE')))
        .limit(1);

      if (driverActiveTrip) {
        throw new ConflictError(
          'You already have an active trip. End or cancel it before taking over another vehicle.'
        );
      }

      if (input.readingKm < openTrip.startKm) {
        throw new ValidationError(
          `Reading (${input.readingKm.toLocaleString('en-IN')} km) is lower than the open trip's reading (${openTrip.startKm.toLocaleString('en-IN')} km). Please check the odometer; if an earlier entry is wrong, ask an admin to correct it first.`
        );
      }

      const closedDistance = input.readingKm - openTrip.startKm;
      const exceedsDistanceLimit = closedDistance > appSettings.confirmDistanceKm;

      if (exceedsDistanceLimit && !input.confirmLargeDistance) {
        throw new ConfirmationRequiredError(
          `Estimated distance of ${closedDistance.toLocaleString('en-IN')} km for the previous trip exceeds the ${appSettings.confirmDistanceKm.toLocaleString('en-IN')} km confirmation limit. Confirm to proceed.`,
          {
            kind: 'TAKEOVER_DISTANCE',
            distance: closedDistance,
            thresholdKm: appSettings.confirmDistanceKm,
          }
        );
      }

      const now = new Date();
      const [closedOldTrip] = await tx
        .update(trips)
        .set({
          endKm: input.readingKm,
          distance: closedDistance,
          endTime: now,
          confirmedAt: null,
          status: 'COMPLETED',
          closedByUserId: actor.id,
          closureType: 'NEXT_DRIVER',
          closureReason: `Taken over by ${actor.username}`,
          isEstimated: true,
          needsReview: openTrip.needsReview || exceedsDistanceLimit,
          closurePhotoPath: input.photoPath,
          updatedAt: now,
        })
        .where(eq(trips.id, openTrip.id))
        .returning();

      const [createdNewTrip] = await tx
        .insert(trips)
        .values({
          vehicleId: vehicle.id,
          driverId: actor.id,
          startKm: input.readingKm,
          gapBeforeKm: 0,
          startTime: now,
          purpose: input.purpose.trim(),
          status: 'ACTIVE',
          needsReview: false,
          takeoverPhotoPath: input.photoPath,
          clientRequestId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      await tx
        .update(trips)
        .set({ nextTripId: createdNewTrip.id })
        .where(eq(trips.id, closedOldTrip.id));

      const nextVehicleKm = Math.max(vehicle.currentKm, input.readingKm);
      await tx
        .update(vehicles)
        .set({
          currentKm: nextVehicleKm,
          updatedAt: now,
        })
        .where(eq(vehicles.id, vehicle.id));

      await recordAuditLog(tx, {
        actor: { id: actor.id, username: actor.username },
        action: 'TRIP_CLOSED_BY_TAKEOVER',
        entityType: 'trip',
        entityId: closedOldTrip.id,
        entityLabel: `${vehicle.registrationNumber} · Trip #${closedOldTrip.id}`,
        oldValue: {
          status: openTrip.status,
          startKm: openTrip.startKm,
        },
        newValue: {
          ...toTripAuditSnapshot(closedOldTrip),
          nextTripId: createdNewTrip.id,
        },
        reason: `Next driver takeover at ${input.readingKm} km`,
      });

      await recordAuditLog(tx, {
        actor: { id: actor.id, username: actor.username },
        action: 'TRIP_STARTED_BY_TAKEOVER',
        entityType: 'trip',
        entityId: createdNewTrip.id,
        entityLabel: `${vehicle.registrationNumber} · Trip #${createdNewTrip.id}`,
        oldValue: { previousTripId: closedOldTrip.id, vehicleCurrentKm: vehicle.currentKm },
        newValue: {
          ...toTripAuditSnapshot(createdNewTrip),
          vehicleCurrentKm: nextVehicleKm,
        },
      });

      return createdNewTrip.id;
    });
  } catch (error) {
    const pgInfo = getPgConstraintInfo(error);
    if (pgInfo.code === '23505') {
      if (pgInfo.constraint === 'trips_client_request_id_unique' && clientRequestId) {
        const [replayed] = await database
          .select()
          .from(trips)
          .where(eq(trips.clientRequestId, clientRequestId))
          .limit(1);
        if (replayed && replayed.driverId === actor.id) {
          const [closedTrip, newTrip] = await Promise.all([
            getTripWithRelationsById(database, openTripId),
            getTripWithRelationsById(database, replayed.id),
          ]);
          if (closedTrip && newTrip) {
            return { closedTrip, newTrip, idempotentReplay: true };
          }
        }
      }
      if (pgInfo.constraint === 'one_open_trip_per_vehicle') {
        throw new ConflictError('Another driver took over this vehicle moments ago.');
      }
      if (pgInfo.constraint === 'one_active_trip_per_driver') {
        throw new ConflictError(
          'You already have an active trip. End or cancel it before taking over another vehicle.'
        );
      }
    }
    throw error;
  }

  const [closedTrip, newTrip] = await Promise.all([
    getTripWithRelationsById(database, openTripId),
    getTripWithRelationsById(database, createdNewTripId),
  ]);
  if (!closedTrip || !newTrip) {
    throw new Error('Takeover trips could not be loaded.');
  }

  return {
    closedTrip,
    newTrip,
    idempotentReplay: replayTripId !== null,
  };
}

export async function closeAwaitingAndStartNewTrip(
  database: AppDatabase,
  actor: TripActor,
  awaitingTripId: number,
  input: CloseAwaitingAndStartInput,
  photoRoot?: string
): Promise<{
  closedTrip: TripWithRelations;
  newTrip: TripWithRelations;
  idempotentReplay: boolean;
}> {
  const clientRequestId = input.clientRequestId?.trim() || null;

  if (clientRequestId) {
    const [existingByReq] = await database
      .select()
      .from(trips)
      .where(eq(trips.clientRequestId, clientRequestId))
      .limit(1);

    if (existingByReq) {
      if (existingByReq.driverId !== actor.id) {
        throw new ConflictError('Duplicate request ID belongs to another user.');
      }
      const [closedTrip, newTrip] = await Promise.all([
        getTripWithRelationsById(database, awaitingTripId),
        getTripWithRelationsById(database, existingByReq.id),
      ]);
      if (closedTrip && newTrip) {
        return { closedTrip, newTrip, idempotentReplay: true };
      }
    }
  }

  assertPhotoOwnedByActor(input.photoPath, actor.id);
  await verifyStoredPhotoExists(input.photoPath, photoRoot);
  const appSettings = await getSettings(database);

  let createdNewTripId: number;
  let replayTripId: number | null = null;

  try {
    createdNewTripId = await database.transaction(async (tx) => {
      const [openTrip] = await tx
        .select()
        .from(trips)
        .where(eq(trips.id, awaitingTripId))
        .for('update');

      if (!openTrip) {
        throw new NotFoundError('Awaiting reading trip not found.');
      }

      const [vehicle] = await tx
        .select()
        .from(vehicles)
        .where(eq(vehicles.id, openTrip.vehicleId))
        .for('update');

      if (!vehicle) {
        throw new NotFoundError('Associated vehicle not found.');
      }

      if (clientRequestId) {
        const [existingInTx] = await tx
          .select({ id: trips.id, driverId: trips.driverId })
          .from(trips)
          .where(eq(trips.clientRequestId, clientRequestId))
          .limit(1);

        if (existingInTx) {
          if (existingInTx.driverId !== actor.id) {
            throw new ConflictError('Duplicate request ID belongs to another user.');
          }
          replayTripId = existingInTx.id;
          return existingInTx.id;
        }
      }

      if (!vehicle.isActive) {
        throw new ConflictError(`Vehicle ${vehicle.registrationNumber} is inactive.`);
      }

      if (openTrip.driverId !== actor.id) {
        throw new ForbiddenError('This Awaiting Reading trip belongs to another driver. Use Take Over instead.');
      }

      if (openTrip.status !== 'AWAITING_READING') {
        throw new ConflictError('Only an Awaiting Reading trip can use Close & Start New Trip.');
      }

      const [driverActiveTrip] = await tx
        .select({ id: trips.id })
        .from(trips)
        .where(and(eq(trips.driverId, actor.id), eq(trips.status, 'ACTIVE')))
        .limit(1);

      if (driverActiveTrip) {
        throw new ConflictError(
          'You already have an active trip. End or cancel it before starting another.'
        );
      }

      if (input.readingKm < openTrip.startKm) {
        throw new ValidationError(
          `Reading (${input.readingKm.toLocaleString('en-IN')} km) is lower than the trip's starting reading (${openTrip.startKm.toLocaleString('en-IN')} km).`
        );
      }

      const closedDistance = input.readingKm - openTrip.startKm;
      const exceedsDistanceLimit = closedDistance > appSettings.confirmDistanceKm;

      if (exceedsDistanceLimit && !input.confirmLargeDistance) {
        throw new ConfirmationRequiredError(
          `Estimated distance of ${closedDistance.toLocaleString('en-IN')} km exceeds the ${appSettings.confirmDistanceKm.toLocaleString('en-IN')} km confirmation limit. Confirm to proceed.`,
          {
            kind: 'DISTANCE',
            distance: closedDistance,
            thresholdKm: appSettings.confirmDistanceKm,
          }
        );
      }

      const now = new Date();
      const [closedOldTrip] = await tx
        .update(trips)
        .set({
          endKm: input.readingKm,
          distance: closedDistance,
          endTime: now,
          confirmedAt: null,
          status: 'COMPLETED',
          closedByUserId: actor.id,
          closureType: 'ORIGINAL_DRIVER',
          closureReason: openTrip.closureReason ?? 'Closed as Estimated when returning to vehicle',
          isEstimated: true,
          needsReview: openTrip.needsReview || exceedsDistanceLimit,
          closurePhotoPath: input.photoPath,
          updatedAt: now,
        })
        .where(eq(trips.id, openTrip.id))
        .returning();

      const [createdNewTrip] = await tx
        .insert(trips)
        .values({
          vehicleId: vehicle.id,
          driverId: actor.id,
          startKm: input.readingKm,
          gapBeforeKm: 0,
          startTime: now,
          purpose: input.purpose.trim(),
          status: 'ACTIVE',
          needsReview: false,
          takeoverPhotoPath: input.photoPath,
          clientRequestId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      await tx
        .update(trips)
        .set({ nextTripId: createdNewTrip.id })
        .where(eq(trips.id, closedOldTrip.id));

      const nextVehicleKm = Math.max(vehicle.currentKm, input.readingKm);
      await tx
        .update(vehicles)
        .set({
          currentKm: nextVehicleKm,
          updatedAt: now,
        })
        .where(eq(vehicles.id, vehicle.id));

      await recordAuditLog(tx, {
        actor: { id: actor.id, username: actor.username },
        action: 'TRIP_CLOSED_ESTIMATED_ON_RETURN',
        entityType: 'trip',
        entityId: closedOldTrip.id,
        entityLabel: `${vehicle.registrationNumber} · Trip #${closedOldTrip.id}`,
        oldValue: { status: openTrip.status, startKm: openTrip.startKm },
        newValue: { ...toTripAuditSnapshot(closedOldTrip), nextTripId: createdNewTrip.id },
      });

      await recordAuditLog(tx, {
        actor: { id: actor.id, username: actor.username },
        action: 'TRIP_STARTED',
        entityType: 'trip',
        entityId: createdNewTrip.id,
        entityLabel: `${vehicle.registrationNumber} · Trip #${createdNewTrip.id}`,
        oldValue: { previousTripId: closedOldTrip.id, vehicleCurrentKm: vehicle.currentKm },
        newValue: { ...toTripAuditSnapshot(createdNewTrip), vehicleCurrentKm: nextVehicleKm },
      });

      return createdNewTrip.id;
    });
  } catch (error) {
    const pgInfo = getPgConstraintInfo(error);
    if (pgInfo.code === '23505' && pgInfo.constraint === 'one_active_trip_per_driver') {
      throw new ConflictError(
        'You already have an active trip. End or cancel it before starting another.'
      );
    }
    throw error;
  }

  const [closedTrip, newTrip] = await Promise.all([
    getTripWithRelationsById(database, awaitingTripId),
    getTripWithRelationsById(database, createdNewTripId),
  ]);
  if (!closedTrip || !newTrip) {
    throw new Error('Trips could not be loaded.');
  }
  return {
    closedTrip,
    newTrip,
    idempotentReplay: replayTripId !== null,
  };
}

export async function adminCloseTrip(
  database: AppDatabase,
  actor: TripActor,
  tripId: number,
  input: AdminCloseTripInput
): Promise<TripWithRelations> {
  if (actor.role !== 'ADMIN') {
    throw new ForbiddenError('Only administrators can close another driver trip.');
  }

  const appSettings = await getSettings(database);

  await database.transaction(async (tx) => {
    const [trip] = await tx.select().from(trips).where(eq(trips.id, tripId)).for('update');
    if (!trip) {
      throw new NotFoundError('Trip not found.');
    }

    if (trip.status !== 'ACTIVE' && trip.status !== 'AWAITING_READING') {
      throw new ConflictError(`This trip is already ${trip.status.toLowerCase()}.`);
    }

    const [vehicle] = await tx
      .select()
      .from(vehicles)
      .where(eq(vehicles.id, trip.vehicleId))
      .for('update');
    if (!vehicle) {
      throw new NotFoundError('Associated vehicle not found.');
    }

    if (input.endKm < trip.startKm) {
      throw new ValidationError(
        `Ending reading (${input.endKm.toLocaleString('en-IN')} km) cannot be lower than starting reading (${trip.startKm.toLocaleString('en-IN')} km).`
      );
    }

    const distance = input.endKm - trip.startKm;
    const exceedsDistanceLimit = distance > appSettings.confirmDistanceKm;

    if (exceedsDistanceLimit && !input.confirmLargeDistance) {
      throw new ConfirmationRequiredError(
        `Trip distance of ${distance.toLocaleString('en-IN')} km exceeds the ${appSettings.confirmDistanceKm.toLocaleString('en-IN')} km confirmation limit. Confirm to proceed.`,
        {
          kind: 'DISTANCE',
          distance,
          thresholdKm: appSettings.confirmDistanceKm,
        }
      );
    }

    const now = new Date();
    const isEstimated = !(input.confirmedAtActualEnd ?? false);
    const confirmedAt = isEstimated ? null : now;
    const nextVehicleKm = Math.max(vehicle.currentKm, input.endKm);

    const [updated] = await tx
      .update(trips)
      .set({
        endKm: input.endKm,
        distance,
        endTime: now,
        confirmedAt,
        status: 'COMPLETED',
        closedByUserId: actor.id,
        closureType: 'ADMIN',
        closureReason: input.reason.trim(),
        isEstimated,
        driverAckStatus: isEstimated ? null : 'CONFIRMED',
        driverAckAt: isEstimated ? null : now,
        needsReview: trip.needsReview || exceedsDistanceLimit,
        updatedAt: now,
      })
      .where(eq(trips.id, tripId))
      .returning();

    await tx
      .update(vehicles)
      .set({ currentKm: nextVehicleKm, updatedAt: now })
      .where(eq(vehicles.id, vehicle.id));

    await recordAuditLog(tx, {
      actor: { id: actor.id, username: actor.username },
      action: 'TRIP_ADMIN_CLOSED',
      entityType: 'trip',
      entityId: updated.id,
      entityLabel: `${vehicle.registrationNumber} · Trip #${updated.id}`,
      oldValue: {
        status: trip.status,
        startKm: trip.startKm,
        vehicleCurrentKm: vehicle.currentKm,
      },
      newValue: {
        ...toTripAuditSnapshot(updated),
        vehicleCurrentKm: nextVehicleKm,
      },
      reason: input.reason.trim(),
    });
  });

  const hydrated = await getTripWithRelationsById(database, tripId);
  if (!hydrated) throw new NotFoundError('Trip not found.');
  return hydrated;
}

export async function acknowledgeEstimatedTrip(
  database: AppDatabase,
  actor: TripActor,
  tripId: number,
  input: AcknowledgeEstimatedTripInput
): Promise<TripWithRelations> {
  await database.transaction(async (tx) => {
    const [trip] = await tx.select().from(trips).where(eq(trips.id, tripId)).for('update');
    if (!trip) {
      throw new NotFoundError('Trip not found.');
    }

    if (trip.driverId !== actor.id) {
      throw new ForbiddenError('Only the original trip driver can confirm or acknowledge this trip.');
    }

    if (trip.status !== 'COMPLETED' || !trip.isEstimated) {
      throw new ConflictError('Only completed Estimated trips can be confirmed or acknowledged.');
    }

    const [vehicle] = await tx
      .select({ registrationNumber: vehicles.registrationNumber })
      .from(vehicles)
      .where(eq(vehicles.id, trip.vehicleId))
      .limit(1);

    const now = new Date();
    const isConfirming = input.choice === 'CONFIRMED';

    const [updated] = await tx
      .update(trips)
      .set({
        isEstimated: !isConfirming,
        confirmedAt: isConfirming ? now : null,
        driverAckStatus: input.choice,
        driverAckAt: now,
        needsReview: isConfirming ? false : trip.needsReview,
        updatedAt: now,
      })
      .where(eq(trips.id, tripId))
      .returning();

    await recordAuditLog(tx, {
      actor: { id: actor.id, username: actor.username },
      action: isConfirming ? 'TRIP_ESTIMATE_CONFIRMED' : 'TRIP_ESTIMATE_DONT_REMEMBER',
      entityType: 'trip',
      entityId: updated.id,
      entityLabel: `${vehicle?.registrationNumber ?? 'Vehicle'} · Trip #${updated.id}`,
      oldValue: {
        isEstimated: trip.isEstimated,
        driverAckStatus: trip.driverAckStatus,
      },
      newValue: {
        isEstimated: updated.isEstimated,
        driverAckStatus: updated.driverAckStatus,
      },
    });
  });

  const hydrated = await getTripWithRelationsById(database, tripId);
  if (!hydrated) throw new NotFoundError('Trip not found.');
  return hydrated;
}

export async function submitCorrectionRequest(
  database: AppDatabase,
  actor: TripActor,
  tripId: number,
  input: CreateCorrectionRequestInput,
  photoRoot?: string
): Promise<CorrectionRequestWithRelations> {
  if (input.photoPath) {
    assertPhotoOwnedByActor(input.photoPath, actor.id);
    await verifyStoredPhotoExists(input.photoPath, photoRoot);
  }

  const createdId = await database.transaction(async (tx) => {
    const [trip] = await tx.select().from(trips).where(eq(trips.id, tripId)).for('update');
    if (!trip) {
      throw new NotFoundError('Trip not found.');
    }

    if (trip.driverId !== actor.id) {
      throw new ForbiddenError('Only the original trip driver can submit a correction request.');
    }

    if (trip.status !== 'COMPLETED') {
      throw new ConflictError('Correction requests can only be submitted for completed trips.');
    }

    const [existingPending] = await tx
      .select({ id: correctionRequests.id })
      .from(correctionRequests)
      .where(
        and(eq(correctionRequests.tripId, tripId), eq(correctionRequests.status, 'PENDING'))
      )
      .limit(1);

    if (existingPending) {
      throw new ConflictError('A correction request for this trip is already pending admin review.');
    }

    const minValidEndKm = getTripMinimumValidEndKm(trip);
    if (input.requestedEndKm < minValidEndKm) {
      throw new ValidationError(
        `Requested ending KM (${input.requestedEndKm.toLocaleString('en-IN')}) cannot be lower than the trip's minimum reading (${minValidEndKm.toLocaleString('en-IN')} km).`
      );
    }

    if (trip.endKm !== null && input.requestedEndKm > trip.endKm) {
      throw new ValidationError(
        `Requested ending KM (${input.requestedEndKm.toLocaleString('en-IN')}) cannot exceed the reading used to close the trip (${trip.endKm.toLocaleString('en-IN')} km).`
      );
    }

    const vehicleTrips = await tx
      .select()
      .from(trips)
      .where(and(eq(trips.vehicleId, trip.vehicleId), ne(trips.status, 'CANCELLED')))
      .orderBy(asc(trips.startTime), asc(trips.id));

    const idx = vehicleTrips.findIndex((t) => t.id === trip.id);
    const nextTrip = idx >= 0 && idx + 1 < vehicleTrips.length ? vehicleTrips[idx + 1] : null;

    if (nextTrip && input.requestedEndKm > nextTrip.startKm) {
      throw new ValidationError(
        `Requested ending KM (${input.requestedEndKm.toLocaleString('en-IN')}) cannot exceed the next trip's starting KM (${nextTrip.startKm.toLocaleString('en-IN')}).`
      );
    }

    const [vehicle] = await tx
      .select({ registrationNumber: vehicles.registrationNumber })
      .from(vehicles)
      .where(eq(vehicles.id, trip.vehicleId))
      .limit(1);

    const storedReason =
      input.reason && input.reason.trim().length > 0
        ? input.reason.trim()
        : 'Supporting odometer photo provided';

    const now = new Date();
    const [inserted] = await tx
      .insert(correctionRequests)
      .values({
        tripId: trip.id,
        requestedByUserId: actor.id,
        requestedStartKm: null,
        requestedEndKm: input.requestedEndKm,
        reason: storedReason,
        photoPath: input.photoPath ?? null,
        status: 'PENDING',
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await tx
      .update(trips)
      .set({
        driverAckStatus: 'DISPUTED',
        driverAckAt: now,
        needsReview: true,
        updatedAt: now,
      })
      .where(eq(trips.id, trip.id));

    await recordAuditLog(tx, {
      actor: { id: actor.id, username: actor.username },
      action: 'CORRECTION_REQUEST_SUBMITTED',
      entityType: 'correction',
      entityId: inserted.id,
      entityLabel: `${vehicle?.registrationNumber ?? 'Vehicle'} · Trip #${trip.id}`,
      oldValue: { endKm: trip.endKm, distance: trip.distance },
      newValue: { requestedEndKm: input.requestedEndKm, hasPhoto: Boolean(input.photoPath) },
      reason: storedReason,
    });

    return inserted.id;
  });

  const list = await listCorrectionRequests(database, { id: createdId });
  const found = list[0];
  if (!found) throw new NotFoundError('Correction request not found.');
  return found;
}

export async function reviewCorrectionRequest(
  database: AppDatabase,
  actor: TripActor,
  requestId: number,
  input: ReviewCorrectionRequestInput
): Promise<CorrectionRequestWithRelations> {
  if (actor.role !== 'ADMIN') {
    throw new ForbiddenError('Only administrators can approve or reject correction requests.');
  }

  await database.transaction(async (tx) => {
    const [reqRecord] = await tx
      .select()
      .from(correctionRequests)
      .where(eq(correctionRequests.id, requestId))
      .for('update');

    if (!reqRecord) {
      throw new NotFoundError('Correction request not found.');
    }

    if (reqRecord.status !== 'PENDING') {
      throw new ConflictError(`This correction request is already ${reqRecord.status.toLowerCase()}.`);
    }

    const [trip] = await tx
      .select()
      .from(trips)
      .where(eq(trips.id, reqRecord.tripId))
      .for('update');
    if (!trip) {
      throw new NotFoundError('Associated trip not found.');
    }

    const [vehicle] = await tx
      .select()
      .from(vehicles)
      .where(eq(vehicles.id, trip.vehicleId))
      .for('update');
    if (!vehicle) {
      throw new NotFoundError('Associated vehicle not found.');
    }

    const now = new Date();
    const note = input.reviewNote?.trim() || null;

    if (input.decision === 'REJECTED') {
      await tx
        .update(correctionRequests)
        .set({
          status: 'REJECTED',
          reviewedByUserId: actor.id,
          reviewedAt: now,
          reviewNote: note,
          updatedAt: now,
        })
        .where(eq(correctionRequests.id, requestId));

      await recordAuditLog(tx, {
        actor: { id: actor.id, username: actor.username },
        action: 'CORRECTION_REQUEST_REJECTED',
        entityType: 'correction',
        entityId: requestId,
        entityLabel: `${vehicle.registrationNumber} · Trip #${trip.id}`,
        oldValue: { status: 'PENDING' },
        newValue: { status: 'REJECTED' },
        reason: note ?? reqRecord.reason,
      });
      return;
    }

    const targetEndKm = reqRecord.requestedEndKm ?? trip.endKm;
    if (targetEndKm === null) {
      throw new ValidationError('Correction request does not specify a valid ending KM.');
    }

    const minValidEndKm = getTripMinimumValidEndKm(trip);
    if (targetEndKm < minValidEndKm) {
      throw new ValidationError(
        `Requested ending KM (${targetEndKm.toLocaleString('en-IN')}) cannot be lower than the trip's minimum reading (${minValidEndKm.toLocaleString('en-IN')} km).`
      );
    }

    if (trip.endKm !== null && targetEndKm > trip.endKm) {
      throw new ValidationError(
        `Requested ending KM (${targetEndKm.toLocaleString('en-IN')}) cannot exceed the reading used to close the trip (${trip.endKm.toLocaleString('en-IN')} km).`
      );
    }

    const vehicleTrips = await tx
      .select()
      .from(trips)
      .where(and(eq(trips.vehicleId, trip.vehicleId), ne(trips.status, 'CANCELLED')))
      .orderBy(asc(trips.startTime), asc(trips.id))
      .for('update');

    const idx = vehicleTrips.findIndex((t) => t.id === trip.id);
    const nextTrip = idx >= 0 && idx + 1 < vehicleTrips.length ? vehicleTrips[idx + 1] : null;

    if (nextTrip && targetEndKm > nextTrip.startKm) {
      throw new ValidationError(
        `Cannot approve ${targetEndKm.toLocaleString('en-IN')} km because the next trip starts at ${nextTrip.startKm.toLocaleString('en-IN')} km.`
      );
    }

    const newDistance = targetEndKm - trip.startKm;
    const oldUnassignedKm =
      nextTrip && trip.endKm !== null ? Math.max(0, nextTrip.startKm - trip.endKm) : 0;
    const newUnassignedKm = nextTrip ? Math.max(0, nextTrip.startKm - targetEndKm) : 0;

    // Never change nextTrip.startKm; unassigned distance is always derived as nextTrip.startKm - updatedTrip.endKm
    const [updatedTrip] = await tx
      .update(trips)
      .set({
        endKm: targetEndKm,
        distance: newDistance,
        isEstimated: false,
        confirmedAt: now,
        driverAckStatus: 'CONFIRMED',
        driverAckAt: now,
        needsReview: false,
        updatedAt: now,
      })
      .where(eq(trips.id, trip.id))
      .returning();

    if (!nextTrip) {
      await tx
        .update(vehicles)
        .set({
          currentKm: targetEndKm,
          updatedAt: now,
        })
        .where(eq(vehicles.id, vehicle.id));
    }

    await tx
      .update(correctionRequests)
      .set({
        status: 'APPROVED',
        reviewedByUserId: actor.id,
        reviewedAt: now,
        reviewNote: note,
        updatedAt: now,
      })
      .where(eq(correctionRequests.id, requestId));

    await recordAuditLog(tx, {
      actor: { id: actor.id, username: actor.username },
      action: 'CORRECTION_REQUEST_APPROVED',
      entityType: 'correction',
      entityId: requestId,
      entityLabel: `${vehicle.registrationNumber} · Trip #${trip.id}`,
      oldValue: {
        endKm: trip.endKm,
        distance: trip.distance,
        unassignedAfterKm: oldUnassignedKm,
        isEstimated: trip.isEstimated,
      },
      newValue: {
        endKm: updatedTrip.endKm,
        distance: updatedTrip.distance,
        unassignedAfterKm: newUnassignedKm,
        isEstimated: updatedTrip.isEstimated,
      },
      reason: note ?? reqRecord.reason,
    });
  });

  const list = await listCorrectionRequests(database, { id: requestId });
  const found = list[0];
  if (!found) throw new NotFoundError('Correction request not found.');
  return found;
}

interface InternalTripPlan {
  trip: TripRecord;
  driverName: string;
  oldStartKm: number;
  newStartKm: number;
  oldEndKm: number | null;
  newEndKm: number | null;
  oldDistance: number | null;
  newDistance: number | null;
  oldGapBeforeKm: number;
  newGapBeforeKm: number;
}

async function computeAdminCorrectionPlan(
  executor: AppDatabase,
  tripId: number,
  input: AdminCorrectTripPreviewInput,
  lockRows: boolean
): Promise<{
  preview: AdminCorrectionPreview;
  vehicle: { id: number; registrationNumber: string; name: string; currentKm: number };
  plansToPersist: InternalTripPlan[];
}> {
  const tripQuery = executor.select().from(trips).where(eq(trips.id, tripId));
  const [targetTrip] = await (lockRows ? tripQuery.for('update') : tripQuery);
  if (!targetTrip) {
    throw new NotFoundError('Trip not found.');
  }
  if (targetTrip.status === 'CANCELLED') {
    throw new ConflictError('Readings on a cancelled trip cannot be corrected.');
  }

  const vehicleQuery = executor.select().from(vehicles).where(eq(vehicles.id, targetTrip.vehicleId));
  const [vehicle] = await (lockRows ? vehicleQuery.for('update') : vehicleQuery);
  if (!vehicle) {
    throw new NotFoundError('Associated vehicle not found.');
  }

  const tripsSeqQuery = executor
    .select({
      trip: trips,
      driverName: users.name,
    })
    .from(trips)
    .innerJoin(users, eq(trips.driverId, users.id))
    .where(and(eq(trips.vehicleId, targetTrip.vehicleId), ne(trips.status, 'CANCELLED')))
    .orderBy(asc(trips.startTime), asc(trips.id));

  const vehicleTrips = await (lockRows ? tripsSeqQuery.for('update') : tripsSeqQuery);
  const targetIdx = vehicleTrips.findIndex((row) => row.trip.id === targetTrip.id);
  if (targetIdx < 0) {
    throw new NotFoundError('Trip not found in vehicle history.');
  }

  const prevRow = targetIdx > 0 ? vehicleTrips[targetIdx - 1] : null;
  const targetRow = vehicleTrips[targetIdx];
  const nextRow = targetIdx + 1 < vehicleTrips.length ? vehicleTrips[targetIdx + 1] : null;

  const errors: string[] = [];
  const warnings: string[] = [];

  if (input.endKm !== undefined && targetTrip.endKm === null) {
    errors.push('Use Close Trip instead of Correct Readings to close an open trip.');
  }
  if (input.previousTripEndKm !== undefined && !prevRow) {
    errors.push('There is no previous trip on this vehicle to update.');
  } else if (input.previousTripEndKm !== undefined && prevRow && prevRow.trip.endKm === null) {
    errors.push('Previous trip does not have an ending reading to correct.');
  }
  if (input.nextTripStartKm !== undefined && !nextRow) {
    errors.push('There is no next trip on this vehicle to update.');
  }

  // Baseline vehicle KM before the very first non-cancelled trip
  const firstTrip = vehicleTrips[0].trip;
  const initialBaselineKm = Math.max(0, firstTrip.startKm - firstTrip.gapBeforeKm);

  const plans: InternalTripPlan[] = vehicleTrips.map((row, idx) => {
    const t = row.trip;
    let newStartKm = t.startKm;
    let newEndKm = t.endKm;

    if (idx === targetIdx) {
      if (input.startKm !== undefined) newStartKm = input.startKm;
      if (t.endKm !== null && input.endKm !== undefined) newEndKm = input.endKm;
    } else if (prevRow && idx === targetIdx - 1) {
      if (t.endKm !== null && input.previousTripEndKm !== undefined) {
        newEndKm = input.previousTripEndKm;
      }
    } else if (nextRow && idx === targetIdx + 1) {
      if (input.nextTripStartKm !== undefined) {
        newStartKm = input.nextTripStartKm;
      }
    }

    return {
      trip: t,
      driverName: row.driverName,
      oldStartKm: t.startKm,
      newStartKm,
      oldEndKm: t.endKm,
      newEndKm,
      oldDistance: t.distance,
      newDistance: newEndKm !== null ? newEndKm - newStartKm : null,
      oldGapBeforeKm: t.gapBeforeKm,
      newGapBeforeKm: t.gapBeforeKm,
    };
  });

  // Validate per-trip bounds and adjacent trip ordering across the whole sequence
  for (let i = 0; i < plans.length; i += 1) {
    const cur = plans[i];
    if (cur.newStartKm < 0) {
      errors.push(`Trip #${cur.trip.id} starting KM cannot be negative.`);
    }
    if (cur.newEndKm !== null && cur.newEndKm < cur.newStartKm) {
      errors.push(
        `Trip #${cur.trip.id} ending KM (${cur.newEndKm.toLocaleString('en-IN')}) cannot be lower than its starting KM (${cur.newStartKm.toLocaleString('en-IN')}).`
      );
    }

    if (i === 0) {
      cur.newGapBeforeKm = Math.max(0, cur.newStartKm - initialBaselineKm);
    } else {
      const prev = plans[i - 1];
      const prevBound = prev.newEndKm ?? prev.newStartKm;
      if (cur.newStartKm < prevBound) {
        errors.push(
          `Trip #${prev.trip.id} (${prevBound.toLocaleString('en-IN')} km) cannot exceed Trip #${cur.trip.id} starting KM (${cur.newStartKm.toLocaleString('en-IN')} km). Correct linked readings together if both came from the same typo.`
        );
      }
      cur.newGapBeforeKm = Math.max(0, cur.newStartKm - prevBound);
    }
  }

  let maxTripReading = initialBaselineKm;
  for (const p of plans) {
    maxTripReading = Math.max(maxTripReading, p.newStartKm, p.newEndKm ?? p.newStartKm);
  }

  const unassignedForIdx = (idx: number, useNew: boolean): number => {
    if (idx < 0 || idx >= plans.length) return 0;
    const p = plans[idx];
    const next = idx + 1 < plans.length ? plans[idx + 1] : null;
    const endVal = useNew ? p.newEndKm : p.oldEndKm;
    const nextStartVal = next ? (useNew ? next.newStartKm : next.oldStartKm) : null;
    if (endVal === null || nextStartVal === null) return 0;
    return Math.max(0, nextStartVal - endVal);
  };

  const indicesToShow = [targetIdx - 1, targetIdx, targetIdx + 1].filter(
    (i) => i >= 0 && i < plans.length
  );

  const affectedTrips: AdminCorrectionPreviewTrip[] = indicesToShow.map((idx) => {
    const p = plans[idx];
    const oldUnassigned = unassignedForIdx(idx, false);
    const newUnassigned = unassignedForIdx(idx, true);
    const relation: 'previous' | 'target' | 'next' =
      idx === targetIdx ? 'target' : idx < targetIdx ? 'previous' : 'next';

    const changed =
      p.oldStartKm !== p.newStartKm ||
      p.oldEndKm !== p.newEndKm ||
      p.oldDistance !== p.newDistance ||
      oldUnassigned !== newUnassigned;

    if (relation === 'next' && newUnassigned > 0 && p.oldStartKm === p.newStartKm) {
      warnings.push(
        `Trip #${p.trip.id} (${p.driverName}) will keep starting KM ${p.newStartKm.toLocaleString('en-IN')} km with ${newUnassigned.toLocaleString('en-IN')} km unassigned between trips.`
      );
    }

    return {
      tripId: p.trip.id,
      relation,
      driverName: p.driverName,
      status: p.trip.status,
      purpose: p.trip.purpose,
      oldStartKm: p.oldStartKm,
      newStartKm: p.newStartKm,
      oldEndKm: p.oldEndKm,
      newEndKm: p.newEndKm,
      oldDistance: p.oldDistance,
      newDistance: p.newDistance,
      oldUnassignedAfterKm: oldUnassigned,
      newUnassignedAfterKm: newUnassigned,
      changed,
    };
  });

  if (maxTripReading !== vehicle.currentKm) {
    warnings.push(
      `Vehicle ${vehicle.registrationNumber} current KM will recalculate from ${vehicle.currentKm.toLocaleString('en-IN')} km to ${maxTripReading.toLocaleString('en-IN')} km.`
    );
  }

  return {
    preview: {
      valid: errors.length === 0,
      errors,
      warnings,
      vehicleRegistration: vehicle.registrationNumber,
      vehicleName: vehicle.name,
      vehicleOldCurrentKm: vehicle.currentKm,
      vehicleNewCurrentKm: maxTripReading,
      affectedTrips,
    },
    vehicle: {
      id: vehicle.id,
      registrationNumber: vehicle.registrationNumber,
      name: vehicle.name,
      currentKm: vehicle.currentKm,
    },
    plansToPersist: plans.filter(
      (p) =>
        p.oldStartKm !== p.newStartKm ||
        p.oldEndKm !== p.newEndKm ||
        p.oldDistance !== p.newDistance ||
        p.oldGapBeforeKm !== p.newGapBeforeKm
    ),
  };
}

export async function previewAdminTripCorrection(
  database: AppDatabase,
  actor: TripActor,
  tripId: number,
  input: AdminCorrectTripPreviewInput
): Promise<AdminCorrectionPreview> {
  if (actor.role !== 'ADMIN') {
    throw new ForbiddenError('Only administrators can preview trip reading corrections.');
  }
  const { preview } = await computeAdminCorrectionPlan(database, tripId, input, false);
  return preview;
}

export async function adminCorrectTripReadings(
  database: AppDatabase,
  actor: TripActor,
  tripId: number,
  input: AdminCorrectTripInput
): Promise<TripWithRelations> {
  if (actor.role !== 'ADMIN') {
    throw new ForbiddenError('Only administrators can correct trip readings.');
  }

  await database.transaction(async (tx) => {
    const { preview, vehicle, plansToPersist } = await computeAdminCorrectionPlan(
      tx,
      tripId,
      input,
      true
    );

    if (!preview.valid) {
      throw new ValidationError(preview.errors[0] ?? 'Corrected readings are inconsistent.');
    }

    const now = new Date();
    const trimmedReason = input.reason.trim();

    for (const plan of plansToPersist) {
      const [updated] = await tx
        .update(trips)
        .set({
          startKm: plan.newStartKm,
          endKm: plan.newEndKm,
          distance: plan.newDistance,
          gapBeforeKm: plan.newGapBeforeKm,
          needsReview: false,
          updatedAt: now,
        })
        .where(eq(trips.id, plan.trip.id))
        .returning();

      await recordAuditLog(tx, {
        actor: { id: actor.id, username: actor.username },
        action: 'TRIP_READING_CORRECTED',
        entityType: 'trip',
        entityId: updated.id,
        entityLabel: `${vehicle.registrationNumber} · Trip #${updated.id}`,
        oldValue: {
          startKm: plan.oldStartKm,
          endKm: plan.oldEndKm,
          distance: plan.oldDistance,
          gapBeforeKm: plan.oldGapBeforeKm,
          vehicleCurrentKm: vehicle.currentKm,
        },
        newValue: {
          startKm: updated.startKm,
          endKm: updated.endKm,
          distance: updated.distance,
          gapBeforeKm: updated.gapBeforeKm,
          vehicleCurrentKm: preview.vehicleNewCurrentKm,
        },
        reason: trimmedReason,
      });
    }

    if (preview.vehicleNewCurrentKm !== vehicle.currentKm) {
      await tx
        .update(vehicles)
        .set({
          currentKm: preview.vehicleNewCurrentKm,
          updatedAt: now,
        })
        .where(eq(vehicles.id, vehicle.id));
    }
  });

  const hydrated = await getTripWithRelationsById(database, tripId);
  if (!hydrated) throw new NotFoundError('Trip not found.');
  return hydrated;
}

export async function listCorrectionRequests(
  database: AppDatabase,
  filters: { status?: 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'; id?: number; driverId?: number } = {}
): Promise<CorrectionRequestWithRelations[]> {
  const conditions = [];
  if (filters.id) {
    conditions.push(eq(correctionRequests.id, filters.id));
  }
  if (filters.status && filters.status !== 'ALL') {
    conditions.push(eq(correctionRequests.status, filters.status));
  }
  if (filters.driverId) {
    conditions.push(eq(correctionRequests.requestedByUserId, filters.driverId));
  }

  const rows = await database
    .select({
      req: correctionRequests,
      vehicleId: trips.vehicleId,
      vehicleRegistration: vehicles.registrationNumber,
      vehicleName: vehicles.name,
      tripStartKm: trips.startKm,
      tripEndKm: trips.endKm,
      tripNextTripId: trips.nextTripId,
      requestedByName: users.name,
      requestedByUsername: users.username,
    })
    .from(correctionRequests)
    .innerJoin(trips, eq(correctionRequests.tripId, trips.id))
    .innerJoin(vehicles, eq(trips.vehicleId, vehicles.id))
    .innerJoin(users, eq(correctionRequests.requestedByUserId, users.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(correctionRequests.createdAt), desc(correctionRequests.id))
    .limit(100);

  if (rows.length === 0) return [];

  const nextTripIds = Array.from(
    new Set(rows.map((r) => r.tripNextTripId).filter((id): id is number => id !== null))
  );
  const reviewerIds = Array.from(
    new Set(rows.map((r) => r.req.reviewedByUserId).filter((id): id is number => id !== null))
  );

  const [nextTripRows, reviewerRows] = await Promise.all([
    nextTripIds.length > 0
      ? database
          .select({ id: trips.id, startKm: trips.startKm })
          .from(trips)
          .where(inArray(trips.id, nextTripIds))
      : Promise.resolve([]),
    reviewerIds.length > 0
      ? database
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, reviewerIds))
      : Promise.resolve([]),
  ]);

  const nextStartMap = new Map<number, number>(nextTripRows.map((t) => [t.id, t.startKm]));
  const reviewerMap = new Map<number, string>(reviewerRows.map((u) => [u.id, u.name]));

  return rows.map((row) => ({
    ...row.req,
    vehicleId: row.vehicleId,
    vehicleRegistration: row.vehicleRegistration,
    vehicleName: row.vehicleName,
    tripStartKm: row.tripStartKm,
    tripEndKm: row.tripEndKm,
    tripNextStartKm:
      row.tripNextTripId !== null ? nextStartMap.get(row.tripNextTripId) ?? null : null,
    requestedByName: row.requestedByName,
    requestedByUsername: row.requestedByUsername,
    reviewedByName:
      row.req.reviewedByUserId !== null
        ? reviewerMap.get(row.req.reviewedByUserId) ?? null
        : null,
  }));
}

export async function getAuthorizedTripPhoto(
  database: AppDatabase,
  actor: TripActor,
  tripId: number,
  photoRoot?: string
) {
  const [trip] = await database.select().from(trips).where(eq(trips.id, tripId)).limit(1);
  if (!trip) {
    throw new NotFoundError('Trip not found.');
  }

  const photoPath = trip.closurePhotoPath ?? trip.takeoverPhotoPath;
  if (!photoPath) {
    throw new NotFoundError('No odometer photo is attached to this trip.');
  }

  let isInvolvedDriver = trip.driverId === actor.id || trip.closedByUserId === actor.id;
  if (!isInvolvedDriver && trip.nextTripId) {
    const [nextTrip] = await database
      .select({ driverId: trips.driverId })
      .from(trips)
      .where(eq(trips.id, trip.nextTripId))
      .limit(1);
    if (nextTrip?.driverId === actor.id) {
      isInvolvedDriver = true;
    }
  }
  if (!isInvolvedDriver) {
    const [previousTrip] = await database
      .select({ driverId: trips.driverId })
      .from(trips)
      .where(eq(trips.nextTripId, trip.id))
      .limit(1);
    if (previousTrip?.driverId === actor.id) {
      isInvolvedDriver = true;
    }
  }

  if (actor.role !== 'ADMIN' && !isInvolvedDriver) {
    throw new ForbiddenError(
      'Only administrators and the drivers involved in this trip can view this odometer photo.'
    );
  }

  return await readStoredPhotoForAuthorizedUser(photoPath, photoRoot);
}

export async function getAuthorizedCorrectionPhoto(
  database: AppDatabase,
  actor: TripActor,
  requestId: number,
  photoRoot?: string
) {
  const [reqRecord] = await database
    .select()
    .from(correctionRequests)
    .where(eq(correctionRequests.id, requestId))
    .limit(1);

  if (!reqRecord) {
    throw new NotFoundError('Correction request not found.');
  }
  if (!reqRecord.photoPath) {
    throw new NotFoundError('No photo attached to this correction request.');
  }

  const [trip] = await database
    .select({ driverId: trips.driverId, closedByUserId: trips.closedByUserId })
    .from(trips)
    .where(eq(trips.id, reqRecord.tripId))
    .limit(1);

  const isInvolved =
    actor.role === 'ADMIN' ||
    reqRecord.requestedByUserId === actor.id ||
    trip?.driverId === actor.id ||
    trip?.closedByUserId === actor.id;

  if (!isInvolved) {
    throw new ForbiddenError('You do not have permission to view this correction photo.');
  }

  return await readStoredPhotoForAuthorizedUser(reqRecord.photoPath, photoRoot);
}

export async function getDriverTripWorkspace(
  database: AppDatabase,
  driverId: number
): Promise<{
  activeTrip: TripWithRelations | null;
  awaitingReadingTrips: TripWithRelations[];
  estimatedTripsNeedingAck: TripWithRelations[];
  myTrips: TripWithRelations[];
  myCorrectionRequests: CorrectionRequestWithRelations[];
  vehicles: DriverVehicleItem[];
}> {
  const [driverTripsRows, vehicleItems, appSettings, myCorrections] = await Promise.all([
    database
      .select({
        trip: trips,
        vehicleRegistration: vehicles.registrationNumber,
        vehicleName: vehicles.name,
        vehicleCurrentKm: vehicles.currentKm,
        driverName: users.name,
        driverUsername: users.username,
      })
      .from(trips)
      .innerJoin(vehicles, eq(trips.vehicleId, vehicles.id))
      .innerJoin(users, eq(trips.driverId, users.id))
      .where(eq(trips.driverId, driverId))
      .orderBy(desc(trips.startTime), desc(trips.id)),
    listAvailableVehiclesForDriver(database),
    getSettings(database),
    listCorrectionRequests(database, { driverId }),
  ]);

  const myTrips = await hydrateTrips(database, driverTripsRows, appSettings.incompleteTripHours);

  const activeTrip = myTrips.find((t) => t.status === 'ACTIVE') ?? null;
  const awaitingReadingTrips = myTrips.filter((t) => t.status === 'AWAITING_READING');
  const estimatedTripsNeedingAck = myTrips.filter(
    (t) => t.status === 'COMPLETED' && t.isEstimated && t.driverAckStatus === null
  );

  return {
    activeTrip,
    awaitingReadingTrips,
    estimatedTripsNeedingAck,
    myTrips,
    myCorrectionRequests: myCorrections,
    vehicles: vehicleItems,
  };
}

export interface PaginationInfo {
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export interface TripHistoryQueryOptions {
  status?: TripStatus | 'ALL' | 'INCOMPLETE';
  vehicleId?: number;
  driverId?: number;
  startDate?: string;
  endDate?: string;
  page?: number;
  pageSize?: number;
  exportAll?: boolean;
}

export async function listTripsHistory(
  database: AppDatabase,
  options: TripHistoryQueryOptions = {}
): Promise<{ trips: TripWithRelations[]; pagination: PaginationInfo }> {
  const appSettings = await getSettings(database);
  const page = Math.max(1, options.page ?? 1);
  const pageSize = options.exportAll ? 5000 : Math.min(100, Math.max(1, options.pageSize ?? 20));
  const offset = options.exportAll ? 0 : (page - 1) * pageSize;

  const conditions: SQL[] = [];

  if (options.status === 'INCOMPLETE') {
    const overdueCutoff = new Date(Date.now() - appSettings.incompleteTripHours * 3600 * 1000);
    conditions.push(inArray(trips.status, ['ACTIVE', 'AWAITING_READING']));
    conditions.push(lte(trips.startTime, overdueCutoff));
  } else if (options.status && options.status !== 'ALL') {
    conditions.push(eq(trips.status, options.status));
  }

  if (options.vehicleId !== undefined) {
    conditions.push(eq(trips.vehicleId, options.vehicleId));
  }
  if (options.driverId !== undefined) {
    conditions.push(eq(trips.driverId, options.driverId));
  }
  if (options.startDate) {
    conditions.push(gte(trips.startTime, kolkataStartOfDayUtc(options.startDate)));
  }
  if (options.endDate) {
    conditions.push(lte(trips.startTime, kolkataEndOfDayUtc(options.endDate)));
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countRow] = await database
    .select({ total: count() })
    .from(trips)
    .where(whereClause);

  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  const rows = await database
    .select({
      trip: trips,
      vehicleRegistration: vehicles.registrationNumber,
      vehicleName: vehicles.name,
      vehicleCurrentKm: vehicles.currentKm,
      driverName: users.name,
      driverUsername: users.username,
    })
    .from(trips)
    .innerJoin(vehicles, eq(trips.vehicleId, vehicles.id))
    .innerJoin(users, eq(trips.driverId, users.id))
    .where(whereClause)
    .orderBy(desc(trips.startTime), desc(trips.id))
    .limit(pageSize)
    .offset(offset);

  const hydrated = await hydrateTrips(database, rows, appSettings.incompleteTripHours);

  return {
    trips: hydrated,
    pagination: {
      page,
      pageSize,
      totalCount,
      totalPages,
    },
  };
}

export async function listTripsForAdmin(
  database: AppDatabase,
  options: { status?: TripStatus | 'ALL' | 'INCOMPLETE' } = {}
): Promise<TripWithRelations[]> {
  const result = await listTripsHistory(database, {
    status: options.status,
    page: 1,
    pageSize: 100,
  });
  return result.trips;
}

export async function getVehicleTripDeepLinkContext(
  database: AppDatabase,
  vehicleId: number
): Promise<{
  vehicle: DriverVehicleItem;
}> {
  const all = await listAvailableVehiclesForDriver(database);
  const found = all.find((v) => v.id === vehicleId);
  if (!found) {
    throw new NotFoundError('Active vehicle not found.');
  }
  return { vehicle: found };
}

export async function getVehicleTripDeepLinkContextByCode(
  database: AppDatabase,
  qrCode: string
): Promise<{
  vehicle: DriverVehicleItem;
}> {
  const trimmed = qrCode.trim();
  if (!/^[a-zA-Z0-9_-]{4,64}$/.test(trimmed)) {
    throw new ValidationError('Invalid vehicle QR code.');
  }
  const all = await listAvailableVehiclesForDriver(database);
  const found = all.find((v) => v.qrCode === trimmed);
  if (!found) {
    throw new NotFoundError('No active vehicle matches this QR code.');
  }
  return { vehicle: found };
}
