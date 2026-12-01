import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const USER_ROLES = ['ADMIN', 'DRIVER'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const VEHICLE_TYPES = [
  'Car',
  'SUV',
  'Hatchback',
  'Sedan',
  'Motorcycle',
  'Scooter',
  'Van',
  'Truck',
  'Other',
] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];

export const FUEL_TYPES = ['Petrol', 'Diesel', 'CNG', 'Electric', 'Hybrid'] as const;
export type FuelType = (typeof FUEL_TYPES)[number];

export const TRIP_STATUSES = ['ACTIVE', 'AWAITING_READING', 'COMPLETED', 'CANCELLED'] as const;
export type TripStatus = (typeof TRIP_STATUSES)[number];

export const CLOSURE_TYPES = ['ORIGINAL_DRIVER', 'ADMIN', 'NEXT_DRIVER'] as const;
export type ClosureType = (typeof CLOSURE_TYPES)[number];

export const DRIVER_ACK_STATUSES = ['CONFIRMED', 'DONT_REMEMBER', 'DISPUTED'] as const;
export type DriverAckStatus = (typeof DRIVER_ACK_STATUSES)[number];

export const CORRECTION_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type CorrectionStatus = (typeof CORRECTION_STATUSES)[number];

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  username: text('username').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').$type<UserRole>().notNull().default('DRIVER'),
  isActive: boolean('is_active').notNull().default(true),
  firebaseUid: text('firebase_uid').unique(),
  licenceExpiry: text('licence_expiry'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable('sessions', {
  id: serial('id').primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const settings = pgTable('settings', {
  id: integer('id').primaryKey().default(1),
  incompleteTripHours: integer('incomplete_trip_hours').notNull().default(12),
  confirmDistanceKm: integer('confirm_distance_km').notNull().default(500),
  timezone: text('timezone').notNull().default('Asia/Kolkata'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const vehicles = pgTable(
  'vehicles',
  {
    id: serial('id').primaryKey(),
    qrCode: text('qr_code')
      .notNull()
      .default(sql`'v_' || substr(md5(random()::text || clock_timestamp()::text), 1, 10)`),
    registrationNumber: text('registration_number').notNull().unique(),
    name: text('name').notNull(),
    brand: text('brand').notNull(),
    model: text('model').notNull(),
    vehicleType: text('vehicle_type').notNull(),
    fuelType: text('fuel_type').notNull(),
    currentKm: integer('current_km').notNull().default(0),
    reserveCapacityLitres: doublePrecision('reserve_capacity_litres'),
    insuranceExpiry: text('insurance_expiry'),
    pucExpiry: text('puc_expiry'),
    roadTaxExpiry: text('road_tax_expiry'),
    permitExpiry: text('permit_expiry'),
    fitnessExpiry: text('fitness_expiry'),
    nextServiceKm: integer('next_service_km'),
    nextServiceDate: text('next_service_date'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('vehicles_qr_code_unique_idx').on(table.qrCode)]
);

export const trips = pgTable(
  'trips',
  {
    id: serial('id').primaryKey(),
    vehicleId: integer('vehicle_id')
      .references(() => vehicles.id, { onDelete: 'restrict' })
      .notNull(),
    driverId: integer('driver_id')
      .references(() => users.id, { onDelete: 'restrict' })
      .notNull(),
    startKm: integer('start_km').notNull(),
    endKm: integer('end_km'),
    distance: integer('distance'),
    gapBeforeKm: integer('gap_before_km').notNull().default(0),
    startTime: timestamp('start_time', { withTimezone: true }).defaultNow().notNull(),
    endTime: timestamp('end_time', { withTimezone: true }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    purpose: text('purpose').notNull(),
    status: text('status').$type<TripStatus>().notNull().default('ACTIVE'),
    closedByUserId: integer('closed_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    closureType: text('closure_type').$type<ClosureType | null>(),
    closureReason: text('closure_reason'),
    isEstimated: boolean('is_estimated').notNull().default(false),
    needsReview: boolean('needs_review').notNull().default(false),
    takeoverPhotoPath: text('takeover_photo_path'),
    closurePhotoPath: text('closure_photo_path'),
    nextTripId: integer('next_trip_id'),
    driverAckStatus: text('driver_ack_status').$type<DriverAckStatus | null>(),
    driverAckAt: timestamp('driver_ack_at', { withTimezone: true }),
    clientRequestId: text('client_request_id').unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('one_open_trip_per_vehicle')
      .on(table.vehicleId)
      .where(sql`${table.status} IN ('ACTIVE', 'AWAITING_READING')`),
    uniqueIndex('one_active_trip_per_driver')
      .on(table.driverId)
      .where(sql`${table.status} = 'ACTIVE'`),
    check('start_km_non_negative', sql`${table.startKm} >= 0`),
    check('end_km_gte_start_km', sql`${table.endKm} IS NULL OR ${table.endKm} >= ${table.startKm}`),
  ]
);

export const correctionRequests = pgTable('correction_requests', {
  id: serial('id').primaryKey(),
  tripId: integer('trip_id')
    .references(() => trips.id, { onDelete: 'restrict' })
    .notNull(),
  requestedByUserId: integer('requested_by_user_id')
    .references(() => users.id, { onDelete: 'restrict' })
    .notNull(),
  requestedStartKm: integer('requested_start_km'),
  requestedEndKm: integer('requested_end_km'),
  reason: text('reason').notNull(),
  photoPath: text('photo_path'),
  status: text('status').$type<CorrectionStatus>().notNull().default('PENDING'),
  reviewedByUserId: integer('reviewed_by_user_id').references(() => users.id, {
    onDelete: 'restrict',
  }),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  reviewNote: text('review_note'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'restrict' }),
  actorUsername: text('actor_username').notNull(),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  entityLabel: text('entity_label').notNull(),
  oldValue: jsonb('old_value').$type<Record<string, unknown> | null>(),
  newValue: jsonb('new_value').$type<Record<string, unknown> | null>(),
  reason: text('reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  sessions: many(sessions),
  auditLogs: many(auditLogs),
  trips: many(trips, { relationName: 'driverTrips' }),
  closedTrips: many(trips, { relationName: 'closedTrips' }),
  correctionRequests: many(correctionRequests, { relationName: 'requestedCorrections' }),
  reviewedCorrections: many(correctionRequests, { relationName: 'reviewedCorrections' }),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, {
    fields: [sessions.userId],
    references: [users.id],
  }),
}));

export const vehiclesRelations = relations(vehicles, ({ many }) => ({
  trips: many(trips),
}));

export const tripsRelations = relations(trips, ({ one, many }) => ({
  vehicle: one(vehicles, {
    fields: [trips.vehicleId],
    references: [vehicles.id],
  }),
  driver: one(users, {
    fields: [trips.driverId],
    references: [users.id],
    relationName: 'driverTrips',
  }),
  closedBy: one(users, {
    fields: [trips.closedByUserId],
    references: [users.id],
    relationName: 'closedTrips',
  }),
  correctionRequests: many(correctionRequests),
}));

export const correctionRequestsRelations = relations(correctionRequests, ({ one }) => ({
  trip: one(trips, {
    fields: [correctionRequests.tripId],
    references: [trips.id],
  }),
  requestedBy: one(users, {
    fields: [correctionRequests.requestedByUserId],
    references: [users.id],
    relationName: 'requestedCorrections',
  }),
  reviewedBy: one(users, {
    fields: [correctionRequests.reviewedByUserId],
    references: [users.id],
    relationName: 'reviewedCorrections',
  }),
}));

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  actor: one(users, {
    fields: [auditLogs.actorUserId],
    references: [users.id],
  }),
}));

export type UserRecord = typeof users.$inferSelect;
export type NewUserRecord = typeof users.$inferInsert;
export type SessionRecord = typeof sessions.$inferSelect;
export type SettingsRecord = typeof settings.$inferSelect;
export type VehicleRecord = typeof vehicles.$inferSelect;
export type NewVehicleRecord = typeof vehicles.$inferInsert;
export type TripRecord = typeof trips.$inferSelect;
export type NewTripRecord = typeof trips.$inferInsert;
export type CorrectionRequestRecord = typeof correctionRequests.$inferSelect;
export type NewCorrectionRequestRecord = typeof correctionRequests.$inferInsert;
export type AuditLogRecord = typeof auditLogs.$inferSelect;
