import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { AppDatabase } from '../db/index.ts';
import { CORRECTION_STATUSES, TRIP_STATUSES } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import { listAuditLogs } from '../services/auditService.ts';
import {
  bootstrapFirstAdmin,
  getBootstrapStatus,
  getUserStats,
  loginWithFirebaseIdentity,
  loginWithPassword,
  logoutBySessionToken,
} from '../services/authService.ts';
import {
  createDriver,
  deleteUserIfNoHistory,
  listDrivers,
  resetDriverPassword,
  setDriverStatus,
  updateDriver,
} from '../services/driverService.ts';
import { sanitizeCsvFilename } from '../lib/csv.ts';
import { ForbiddenError, AppError, ValidationError } from '../services/errors.ts';
import {
  generateReportCsv,
  generateTripReport,
  generateTripsCsv,
} from '../services/reportService.ts';
import {
  createSignedPhotoUploadUrl,
  saveSignedPhotoUpload,
} from '../services/photoStorageService.ts';
import { getSettings, updateSettings } from '../services/settingsService.ts';
import {
  acknowledgeEstimatedTrip,
  adminCloseTrip,
  adminCorrectTripReadings,
  cancelTrip,
  closeAwaitingAndStartNewTrip,
  endTrip,
  getAuthorizedCorrectionPhoto,
  getAuthorizedTripPhoto,
  getDriverTripWorkspace,
  getVehicleTripDeepLinkContext,
  getVehicleTripDeepLinkContextByCode,
  listCorrectionRequests,
  listTripsForAdmin,
  listTripsHistory,
  markTripAwaitingReading,
  previewAdminTripCorrection,
  reviewCorrectionRequest,
  startTrip,
  submitCorrectionRequest,
  takeoverTrip,
} from '../services/tripService.ts';
import {
  createVehicle,
  deleteVehicleIfNoHistory,
  listAvailableVehiclesForDriver,
  listVehicles,
  regenerateVehicleQrCode,
  setVehicleStatus,
  updateVehicle,
} from '../services/vehicleService.ts';
import { auditLogQuerySchema } from '../shared/schemas/audit.ts';
import { bootstrapAdminSchema, loginSchema } from '../shared/schemas/auth.ts';
import {
  createDriverSchema,
  driverStatusSchema,
  resetDriverPasswordSchema,
  updateDriverSchema,
} from '../shared/schemas/driver.ts';
import { updateSettingsSchema } from '../shared/schemas/settings.ts';
import {
  acknowledgeEstimatedTripSchema,
  adminCloseTripSchema,
  adminCorrectTripPreviewSchema,
  adminCorrectTripSchema,
  awaitingReadingSchema,
  cancelTripSchema,
  closeAwaitingAndStartSchema,
  createCorrectionRequestSchema,
  endTripSchema,
  photoUploadUrlRequestSchema,
  reviewCorrectionRequestSchema,
  startTripSchema,
  takeoverTripSchema,
} from '../shared/schemas/trip.ts';
import {
  adminTripHistoryQuerySchema,
  driverTripHistoryQuerySchema,
  reportExportQuerySchema,
  reportQuerySchema,
  tripsExportQuerySchema,
} from '../shared/schemas/report.ts';
import {
  createVehicleSchema,
  regenerateVehicleQrSchema,
  updateVehicleSchema,
  vehicleStatusSchema,
} from '../shared/schemas/vehicle.ts';
import {
  createRequireAuth,
  extractBearerToken,
  requireRole,
  type AuthenticatedRequest,
} from './middleware/auth.ts';
import { createRateLimitMiddleware, getClientIp } from './middleware/rateLimit.ts';

export interface AppDependencies {
  verifyFirebaseIdToken?: (
    idToken: string
  ) => Promise<{ uid: string; email?: string; emailVerified?: boolean }>;
  photoRoot?: string;
  disableRateLimiting?: boolean;
}

const firebaseLoginSchema = z.object({
  idToken: z.string().min(1, 'Firebase ID token is required.'),
});

const listFilterSchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['all', 'active', 'inactive']).optional().default('all'),
});

const adminCorrectionFilterSchema = z.object({
  status: z.enum(['ALL', ...CORRECTION_STATUSES]).optional().default('ALL'),
});

function parseIdParam(rawId: string | string[] | undefined): number {
  const value = Array.isArray(rawId) ? rawId[0] : rawId;
  const parsed = Number(value);
  if (!value || !Number.isInteger(parsed) || parsed <= 0) {
    throw new ValidationError('Invalid record ID.');
  }
  return parsed;
}

function getActor(req: AuthenticatedRequest) {
  if (!req.authUser) {
    throw new ValidationError('Authenticated user is required.');
  }
  return {
    id: req.authUser.id,
    username: req.authUser.username,
    role: req.authUser.role,
  };
}

function isMalformedJsonError(error: unknown): boolean {
  return (
    error instanceof SyntaxError &&
    typeof (error as { status?: unknown; type?: unknown }).status === 'number' &&
    (error as { status?: number }).status === 400
  );
}

function handleRouteError(res: Response, error: unknown, fallbackMessage: string): void {
  if (error instanceof AppError) {
    res.status(error.statusCode).json({
      error: error.message,
      code: error.code,
      ...(error.details ? { details: error.details } : {}),
    });
    return;
  }
  if (isMalformedJsonError(error)) {
    res.status(400).json({ error: 'Invalid JSON request body.', code: 'VALIDATION_ERROR' });
    return;
  }
  if (error instanceof z.ZodError) {
    const firstIssue = error.issues[0]?.message ?? 'Invalid request data.';
    res.status(400).json({ error: firstIssue, code: 'VALIDATION_ERROR' });
    return;
  }
  console.error(fallbackMessage, error);
  res.status(500).json({ error: fallbackMessage, code: 'INTERNAL_ERROR' });
}

export function createApp(database: AppDatabase, deps?: AppDependencies) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  const skipRateLimit = () => Boolean(deps?.disableRateLimiting);

  const loginIpLimiter = createRateLimitMiddleware({
    name: 'login-ip',
    windowMs: 15 * 60 * 1000,
    maxRequests: 60,
    skip: skipRateLimit,
  });

  const loginIdentityLimiter = createRateLimitMiddleware({
    name: 'login-identity',
    windowMs: 15 * 60 * 1000,
    maxRequests: 12,
    keyGenerator: (req) => {
      const rawUser =
        req.body && typeof req.body === 'object' && typeof (req.body as { username?: unknown }).username === 'string'
          ? (req.body as { username: string }).username.trim().toLowerCase()
          : '';
      return `${getClientIp(req)}:${rawUser || 'anonymous'}`;
    },
    skip: skipRateLimit,
  });

  const firebaseAuthLimiter = createRateLimitMiddleware({
    name: 'firebase-auth-ip',
    windowMs: 15 * 60 * 1000,
    maxRequests: 25,
    skip: skipRateLimit,
  });

  const bootstrapLimiter = createRateLimitMiddleware({
    name: 'bootstrap-admin-ip',
    windowMs: 15 * 60 * 1000,
    maxRequests: 10,
    skip: skipRateLimit,
  });

  const photoUploadLimiter = createRateLimitMiddleware({
    name: 'photo-upload-ip',
    windowMs: 10 * 60 * 1000,
    maxRequests: 40,
    skip: skipRateLimit,
  });

  const requireAuth = createRequireAuth(database);
  const verifyFirebaseToken =
    deps?.verifyFirebaseIdToken ??
    (async (idToken: string) => {
      const decoded = await adminAuth.verifyIdToken(idToken);
      return {
        uid: decoded.uid,
        email: decoded.email,
        emailVerified: Boolean(decoded.email_verified),
      };
    });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get('/api/auth/bootstrap-status', async (_req: Request, res: Response) => {
    try {
      const status = await getBootstrapStatus(database);
      res.json(status);
    } catch (error) {
      handleRouteError(res, error, 'Unable to check setup status.');
    }
  });

  app.post('/api/auth/bootstrap-admin', bootstrapLimiter, async (req: Request, res: Response) => {
    try {
      const input = bootstrapAdminSchema.parse(req.body);
      const result = await bootstrapFirstAdmin(database, input);
      res.status(201).json(result);
    } catch (error) {
      handleRouteError(res, error, 'Unable to create initial administrator.');
    }
  });

  app.post(
    '/api/auth/login',
    loginIpLimiter,
    loginIdentityLimiter,
    async (req: Request, res: Response) => {
      try {
        const input = loginSchema.parse(req.body);
        const result = await loginWithPassword(database, input);
        res.json(result);
      } catch (error) {
        handleRouteError(res, error, 'Unable to sign in.');
      }
    }
  );

  app.post('/api/auth/firebase', firebaseAuthLimiter, async (req: Request, res: Response) => {
    try {
      const { idToken } = firebaseLoginSchema.parse(req.body);
      const verified = await verifyFirebaseToken(idToken);
      const result = await loginWithFirebaseIdentity(
        database,
        verified.uid,
        verified.email,
        verified.emailVerified ?? false
      );
      res.json(result);
    } catch (error) {
      handleRouteError(res, error, 'Unable to verify Google sign-in.');
    }
  });

  // Public sign-up is explicitly disabled across all endpoints.
  const rejectSignUp = (_req: Request, res: Response) => {
    res.status(403).json({
      error: 'Public sign-up is disabled. Ask an administrator to create your account.',
      code: 'SIGNUP_DISABLED',
    });
  };
  app.post('/api/auth/signup', rejectSignUp);
  app.post('/api/auth/register', rejectSignUp);

  app.post('/api/auth/logout', async (req: Request, res: Response) => {
    try {
      const token = extractBearerToken(req);
      if (token) {
        await logoutBySessionToken(database, token);
      }
      res.json({ ok: true });
    } catch (error) {
      handleRouteError(res, error, 'Unable to sign out.');
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ user: req.authUser });
  });

  // Private odometer photo signed upload & authorized download
  app.post(
    '/api/photos/upload-url',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const input = photoUploadUrlRequestSchema.parse(req.body);
        const signed = await createSignedPhotoUploadUrl(getActor(req).id, input.contentType);
        res.json(signed);
      } catch (error) {
        handleRouteError(res, error, 'Unable to issue signed photo upload URL.');
      }
    }
  );

  app.put(
    '/api/photos/upload',
    photoUploadLimiter,
    express.raw({
      type: ['image/jpeg', 'image/png', 'image/webp', 'application/octet-stream'],
      limit: '2mb',
    }),
    async (req: Request, res: Response) => {
      try {
        const rawToken = typeof req.query.token === 'string' ? req.query.token : '';
        if (!rawToken) {
          throw new ValidationError('Missing signed upload token.');
        }
        const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const saved = await saveSignedPhotoUpload(
          rawToken,
          buffer,
          req.header('content-type'),
          deps?.photoRoot
        );
        res.json({ ok: true, ...saved });
      } catch (error) {
        handleRouteError(res, error, 'Unable to store odometer photo.');
      }
    }
  );

  app.get(
    '/api/trips/:id/photo',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const tripId = parseIdParam(req.params.id);
        const photo = await getAuthorizedTripPhoto(database, getActor(req), tripId, deps?.photoRoot);
        res.setHeader('Content-Type', photo.contentType);
        res.setHeader('Cache-Control', 'private, no-store');
        res.send(photo.buffer);
      } catch (error) {
        handleRouteError(res, error, 'Unable to load odometer photo.');
      }
    }
  );

  app.get(
    '/api/correction-requests/:id/photo',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const requestId = parseIdParam(req.params.id);
        const photo = await getAuthorizedCorrectionPhoto(
          database,
          getActor(req),
          requestId,
          deps?.photoRoot
        );
        res.setHeader('Content-Type', photo.contentType);
        res.setHeader('Cache-Control', 'private, no-store');
        res.send(photo.buffer);
      } catch (error) {
        handleRouteError(res, error, 'Unable to load correction photo.');
      }
    }
  );

  // Driver & Trip endpoints
  app.get('/api/driver/home', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const actor = getActor(req);
      const [appSettings, workspace] = await Promise.all([
        getSettings(database),
        getDriverTripWorkspace(database, actor.id),
      ]);
      res.json({
        user: req.authUser,
        settings: appSettings,
        ...workspace,
      });
    } catch (error) {
      handleRouteError(res, error, 'Unable to load driver workspace.');
    }
  });

  const assertDriverQuerySelfOnly = (req: AuthenticatedRequest, actorId: number) => {
    if (req.query.driverId !== undefined && req.query.driverId !== '') {
      const requested = Number(req.query.driverId);
      if (requested !== actorId) {
        throw new ForbiddenError('Drivers can only view their own records.');
      }
    }
  };

  app.get('/api/driver/trips', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const actor = getActor(req);
      assertDriverQuerySelfOnly(req, actor.id);
      const filters = driverTripHistoryQuerySchema.parse(req.query);
      const result = await listTripsHistory(database, {
        ...filters,
        driverId: actor.id,
      });
      res.json(result);
    } catch (error) {
      handleRouteError(res, error, 'Unable to load your trip history.');
    }
  });

  app.get(
    '/api/driver/trips/export',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor = getActor(req);
        assertDriverQuerySelfOnly(req, actor.id);
        const filters = driverTripHistoryQuerySchema.parse(req.query);
        const result = await listTripsHistory(database, {
          status: filters.status,
          vehicleId: filters.vehicleId,
          startDate: filters.startDate,
          endDate: filters.endDate,
          driverId: actor.id,
          exportAll: true,
        });
        const csv = generateTripsCsv(result.trips, { driverScoped: true });
        const filename = sanitizeCsvFilename(`my-trips-${actor.username}.csv`);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        res.send(csv);
      } catch (error) {
        handleRouteError(res, error, 'Unable to export your trip history.');
      }
    }
  );

  app.get('/api/driver/reports', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const actor = getActor(req);
      assertDriverQuerySelfOnly(req, actor.id);
      const query = reportQuerySchema.parse(req.query);
      const report = await generateTripReport(
        database,
        actor,
        { ...query, driverId: actor.id },
        { driverScopedOnly: true }
      );
      res.json({ report });
    } catch (error) {
      handleRouteError(res, error, 'Unable to generate your distance report.');
    }
  });

  app.get(
    '/api/driver/reports/export',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const actor = getActor(req);
        assertDriverQuerySelfOnly(req, actor.id);
        const query = reportExportQuerySchema.parse(req.query);
        const report = await generateTripReport(
          database,
          actor,
          { ...query, driverId: actor.id },
          { driverScopedOnly: true }
        );
        const section = query.section === 'driver' ? 'all' : query.section;
        const csv = generateReportCsv(report, section);
        const filename = sanitizeCsvFilename(
          `my-report-${report.range.startDate}-to-${report.range.endDate}.csv`
        );
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        res.send(csv);
      } catch (error) {
        handleRouteError(res, error, 'Unable to export your distance report.');
      }
    }
  );

  app.get('/api/vehicles', requireAuth, async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const available = await listAvailableVehiclesForDriver(database);
      res.json({ vehicles: available });
    } catch (error) {
      handleRouteError(res, error, 'Unable to load available vehicles.');
    }
  });

  app.get(
    '/api/vehicles/code/:code/trip-context',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const rawCode = Array.isArray(req.params.code) ? req.params.code[0] : req.params.code;
        const actor = getActor(req);
        const [context, appSettings, workspace] = await Promise.all([
          getVehicleTripDeepLinkContextByCode(database, rawCode ?? ''),
          getSettings(database),
          getDriverTripWorkspace(database, actor.id),
        ]);
        res.json({
          vehicle: context.vehicle,
          settings: appSettings,
          activeTrip: workspace.activeTrip,
          awaitingReadingTrips: workspace.awaitingReadingTrips,
        });
      } catch (error) {
        handleRouteError(res, error, 'Unable to load vehicle trip details.');
      }
    }
  );

  app.get(
    '/api/vehicles/:id/trip-context',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const vehicleId = parseIdParam(req.params.id);
        const actor = getActor(req);
        const [context, appSettings, workspace] = await Promise.all([
          getVehicleTripDeepLinkContext(database, vehicleId),
          getSettings(database),
          getDriverTripWorkspace(database, actor.id),
        ]);
        res.json({
          vehicle: context.vehicle,
          settings: appSettings,
          activeTrip: workspace.activeTrip,
          awaitingReadingTrips: workspace.awaitingReadingTrips,
        });
      } catch (error) {
        handleRouteError(res, error, 'Unable to load vehicle trip details.');
      }
    }
  );

  app.post('/api/trips/start', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const input = startTripSchema.parse(req.body);
      const result = await startTrip(database, getActor(req), input);
      res.status(result.idempotentReplay ? 200 : 201).json(result);
    } catch (error) {
      handleRouteError(res, error, 'Unable to start trip.');
    }
  });

  app.post('/api/trips/:id/end', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const tripId = parseIdParam(req.params.id);
      const input = endTripSchema.parse(req.body);
      const result = await endTrip(database, getActor(req), tripId, input);
      res.json(result);
    } catch (error) {
      handleRouteError(res, error, 'Unable to end trip.');
    }
  });

  app.post(
    '/api/trips/:id/awaiting-reading',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const tripId = parseIdParam(req.params.id);
        const input = awaitingReadingSchema.parse(req.body ?? {});
        const trip = await markTripAwaitingReading(database, getActor(req), tripId, input.reason);
        res.json({ trip });
      } catch (error) {
        handleRouteError(res, error, 'Unable to mark trip as awaiting reading.');
      }
    }
  );

  app.post(
    '/api/trips/:id/cancel',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const tripId = parseIdParam(req.params.id);
        const input = cancelTripSchema.parse(req.body);
        const trip = await cancelTrip(database, getActor(req), tripId, input.reason);
        res.json({ trip });
      } catch (error) {
        handleRouteError(res, error, 'Unable to cancel trip.');
      }
    }
  );

  app.post(
    '/api/trips/:id/takeover',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const openTripId = parseIdParam(req.params.id);
        const input = takeoverTripSchema.parse(req.body);
        const result = await takeoverTrip(
          database,
          getActor(req),
          openTripId,
          input,
          deps?.photoRoot
        );
        res.status(result.idempotentReplay ? 200 : 201).json(result);
      } catch (error) {
        handleRouteError(res, error, 'Unable to take over vehicle trip.');
      }
    }
  );

  app.post(
    '/api/trips/:id/close-and-start',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const awaitingTripId = parseIdParam(req.params.id);
        const input = closeAwaitingAndStartSchema.parse(req.body);
        const result = await closeAwaitingAndStartNewTrip(
          database,
          getActor(req),
          awaitingTripId,
          input,
          deps?.photoRoot
        );
        res.status(result.idempotentReplay ? 200 : 201).json(result);
      } catch (error) {
        handleRouteError(res, error, 'Unable to close trip and start a new one.');
      }
    }
  );

  app.post(
    '/api/trips/:id/admin-close',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const tripId = parseIdParam(req.params.id);
        const input = adminCloseTripSchema.parse(req.body);
        const trip = await adminCloseTrip(database, getActor(req), tripId, input);
        res.json({ trip });
      } catch (error) {
        handleRouteError(res, error, 'Unable to close trip as administrator.');
      }
    }
  );

  app.post(
    '/api/trips/:id/acknowledge',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const tripId = parseIdParam(req.params.id);
        const input = acknowledgeEstimatedTripSchema.parse(req.body);
        const trip = await acknowledgeEstimatedTrip(database, getActor(req), tripId, input);
        res.json({ trip });
      } catch (error) {
        handleRouteError(res, error, 'Unable to update trip acknowledgement.');
      }
    }
  );

  app.post(
    '/api/trips/:id/correction-requests',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const tripId = parseIdParam(req.params.id);
        const input = createCorrectionRequestSchema.parse(req.body);
        const correctionRequest = await submitCorrectionRequest(
          database,
          getActor(req),
          tripId,
          input,
          deps?.photoRoot
        );
        res.status(201).json({ correctionRequest });
      } catch (error) {
        handleRouteError(res, error, 'Unable to submit correction request.');
      }
    }
  );

  // Admin overview & settings
  app.get(
    '/api/admin/overview',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const [appSettings, userStats, allVehicles, incompleteTrips, pendingCorrections] =
          await Promise.all([
            getSettings(database),
            getUserStats(database),
            listVehicles(database, { status: 'all' }),
            listTripsForAdmin(database, { status: 'INCOMPLETE' }),
            listCorrectionRequests(database, { status: 'PENDING' }),
          ]);
        const activeVehicles = allVehicles.filter((v) => v.isActive).length;
        res.json({
          user: req.authUser,
          settings: appSettings,
          stats: {
            ...userStats,
            totalVehicles: allVehicles.length,
            activeVehicles,
            incompleteTripsCount: incompleteTrips.length,
            pendingCorrectionsCount: pendingCorrections.length,
          },
          incompleteTrips,
          pendingCorrections,
        });
      } catch (error) {
        handleRouteError(res, error, 'Unable to load admin overview.');
      }
    }
  );

  app.get(
    '/api/admin/settings',
    requireAuth,
    requireRole('ADMIN'),
    async (_req: AuthenticatedRequest, res: Response) => {
      try {
        const appSettings = await getSettings(database);
        res.json({ settings: appSettings });
      } catch (error) {
        handleRouteError(res, error, 'Unable to load settings.');
      }
    }
  );

  app.put(
    '/api/admin/settings',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const input = updateSettingsSchema.parse(req.body);
        const updated = await updateSettings(database, input, getActor(req));
        res.json({ settings: updated });
      } catch (error) {
        handleRouteError(res, error, 'Unable to save settings.');
      }
    }
  );

  // Admin vehicle management
  app.get(
    '/api/admin/vehicles',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const filters = listFilterSchema.parse(req.query);
        const rows = await listVehicles(database, filters);
        res.json({ vehicles: rows });
      } catch (error) {
        handleRouteError(res, error, 'Unable to load vehicles.');
      }
    }
  );

  app.post(
    '/api/admin/vehicles',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const input = createVehicleSchema.parse(req.body);
        const created = await createVehicle(database, getActor(req), input);
        res.status(201).json({ vehicle: created });
      } catch (error) {
        handleRouteError(res, error, 'Unable to create vehicle.');
      }
    }
  );

  app.patch(
    '/api/admin/vehicles/:id',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const vehicleId = parseIdParam(req.params.id);
        const input = updateVehicleSchema.parse(req.body);
        const updated = await updateVehicle(database, getActor(req), vehicleId, input);
        res.json({ vehicle: updated });
      } catch (error) {
        handleRouteError(res, error, 'Unable to update vehicle.');
      }
    }
  );

  app.post(
    '/api/admin/vehicles/:id/status',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const vehicleId = parseIdParam(req.params.id);
        const input = vehicleStatusSchema.parse(req.body);
        const updated = await setVehicleStatus(
          database,
          getActor(req),
          vehicleId,
          input.isActive,
          input.reason
        );
        res.json({ vehicle: updated });
      } catch (error) {
        handleRouteError(res, error, 'Unable to update vehicle status.');
      }
    }
  );

  app.post(
    '/api/admin/vehicles/:id/regenerate-qr',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const vehicleId = parseIdParam(req.params.id);
        const input = regenerateVehicleQrSchema.parse(req.body ?? {});
        const updated = await regenerateVehicleQrCode(
          database,
          getActor(req),
          vehicleId,
          input.reason
        );
        res.json({ vehicle: updated });
      } catch (error) {
        handleRouteError(res, error, 'Unable to regenerate vehicle QR code.');
      }
    }
  );

  app.delete(
    '/api/admin/vehicles/:id',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const vehicleId = parseIdParam(req.params.id);
        await deleteVehicleIfNoHistory(database, vehicleId);
        res.json({ ok: true });
      } catch (error) {
        handleRouteError(res, error, 'Unable to delete vehicle.');
      }
    }
  );

  // Admin driver management
  app.get(
    '/api/admin/drivers',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const filters = listFilterSchema.parse(req.query);
        const rows = await listDrivers(database, filters);
        res.json({ drivers: rows });
      } catch (error) {
        handleRouteError(res, error, 'Unable to load drivers.');
      }
    }
  );

  app.post(
    '/api/admin/drivers',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const input = createDriverSchema.parse(req.body);
        const created = await createDriver(database, getActor(req), input);
        res.status(201).json({ driver: created });
      } catch (error) {
        handleRouteError(res, error, 'Unable to create driver.');
      }
    }
  );

  app.patch(
    '/api/admin/drivers/:id',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const driverId = parseIdParam(req.params.id);
        const input = updateDriverSchema.parse(req.body);
        const updated = await updateDriver(database, getActor(req), driverId, input);
        res.json({ driver: updated });
      } catch (error) {
        handleRouteError(res, error, 'Unable to update driver.');
      }
    }
  );

  app.post(
    '/api/admin/drivers/:id/reset-password',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const driverId = parseIdParam(req.params.id);
        const input = resetDriverPasswordSchema.parse(req.body);
        await resetDriverPassword(
          database,
          getActor(req),
          driverId,
          input.newPassword,
          input.reason
        );
        res.json({ ok: true });
      } catch (error) {
        handleRouteError(res, error, 'Unable to reset driver password.');
      }
    }
  );

  app.post(
    '/api/admin/drivers/:id/status',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const driverId = parseIdParam(req.params.id);
        const input = driverStatusSchema.parse(req.body);
        const updated = await setDriverStatus(
          database,
          getActor(req),
          driverId,
          input.isActive,
          input.reason
        );
        res.json({ driver: updated });
      } catch (error) {
        handleRouteError(res, error, 'Unable to update driver status.');
      }
    }
  );

  app.delete(
    '/api/admin/drivers/:id',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const driverId = parseIdParam(req.params.id);
        await deleteUserIfNoHistory(database, driverId);
        res.json({ ok: true });
      } catch (error) {
        handleRouteError(res, error, 'Unable to delete driver.');
      }
    }
  );

  // Admin trips, reports, exports & correction requests
  app.get(
    '/api/admin/trips',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const filters = adminTripHistoryQuerySchema.parse(req.query);
        const result = await listTripsHistory(database, filters);
        res.json(result);
      } catch (error) {
        handleRouteError(res, error, 'Unable to load trips.');
      }
    }
  );

  app.get(
    '/api/admin/trips/export',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const filters = tripsExportQuerySchema.parse(req.query);
        const result = await listTripsHistory(database, {
          ...filters,
          exportAll: true,
        });
        const csv = generateTripsCsv(result.trips, { driverScoped: false });
        const filename = sanitizeCsvFilename(
          `fleet-trips-${filters.startDate ?? 'all'}-to-${filters.endDate ?? 'all'}.csv`
        );
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        res.send(csv);
      } catch (error) {
        handleRouteError(res, error, 'Unable to export trips CSV.');
      }
    }
  );

  app.get(
    '/api/admin/reports',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const query = reportQuerySchema.parse(req.query);
        const report = await generateTripReport(database, getActor(req), query, {
          driverScopedOnly: false,
        });
        res.json({ report });
      } catch (error) {
        handleRouteError(res, error, 'Unable to generate fleet report.');
      }
    }
  );

  app.get(
    '/api/admin/reports/export',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const query = reportExportQuerySchema.parse(req.query);
        const report = await generateTripReport(database, getActor(req), query, {
          driverScopedOnly: false,
        });
        const csv = generateReportCsv(report, query.section);
        const filename = sanitizeCsvFilename(
          `fleet-report-${report.range.period}-${report.range.startDate}-to-${report.range.endDate}.csv`
        );
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        res.send(csv);
      } catch (error) {
        handleRouteError(res, error, 'Unable to export fleet report CSV.');
      }
    }
  );

  app.post(
    '/api/admin/trips/:id/correct/preview',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const tripId = parseIdParam(req.params.id);
        const input = adminCorrectTripPreviewSchema.parse(req.body ?? {});
        const preview = await previewAdminTripCorrection(database, getActor(req), tripId, input);
        res.json({ preview });
      } catch (error) {
        handleRouteError(res, error, 'Unable to preview trip reading correction.');
      }
    }
  );

  app.post(
    '/api/admin/trips/:id/correct',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const tripId = parseIdParam(req.params.id);
        const input = adminCorrectTripSchema.parse(req.body);
        const trip = await adminCorrectTripReadings(database, getActor(req), tripId, input);
        res.json({ trip });
      } catch (error) {
        handleRouteError(res, error, 'Unable to correct trip readings.');
      }
    }
  );

  app.get(
    '/api/admin/correction-requests',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const filters = adminCorrectionFilterSchema.parse(req.query);
        const correctionRequests = await listCorrectionRequests(database, filters);
        res.json({ correctionRequests });
      } catch (error) {
        handleRouteError(res, error, 'Unable to load correction requests.');
      }
    }
  );

  app.post(
    '/api/admin/correction-requests/:id/review',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const requestId = parseIdParam(req.params.id);
        const input = reviewCorrectionRequestSchema.parse(req.body);
        const correctionRequest = await reviewCorrectionRequest(
          database,
          getActor(req),
          requestId,
          input
        );
        res.json({ correctionRequest });
      } catch (error) {
        handleRouteError(res, error, 'Unable to review correction request.');
      }
    }
  );

  // Admin audit logs
  app.get(
    '/api/admin/audit-logs',
    requireAuth,
    requireRole('ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const filters = auditLogQuerySchema.parse(req.query);
        const logs = await listAuditLogs(database, filters);
        res.json({ logs });
      } catch (error) {
        handleRouteError(res, error, 'Unable to load audit logs.');
      }
    }
  );

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found.', code: 'NOT_FOUND' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    handleRouteError(res, err, 'Unexpected server error.');
  });

  return app;
}
