import { and, desc, eq, gte, lte, type SQL } from 'drizzle-orm';
import type { AppDatabase } from '../db/index.ts';
import { trips, users, vehicles, type TripStatus } from '../db/schema.ts';
import { buildCsv } from '../lib/csv.ts';
import {
  formatKolkataCalendarDate,
  formatKolkataDateTime,
  getKolkataDateString,
  getKolkataMonthRange,
  getKolkataMonthString,
  getKolkataWeekRange,
  getTodayKolkataDateString,
  kolkataEndOfDayUtc,
  kolkataStartOfDayUtc,
} from '../lib/dateTime.ts';
import type { ReportPeriod, ReportQueryInput } from '../shared/schemas/report.ts';
import { ForbiddenError } from './errors.ts';
import { getSettings } from './settingsService.ts';
import { hydrateTrips, type TripActor, type TripWithRelations } from './tripService.ts';

export interface ReportDateRange {
  period: ReportPeriod;
  startDate: string; // YYYY-MM-DD (Asia/Kolkata)
  endDate: string; // YYYY-MM-DD (Asia/Kolkata)
  label: string;
}

export interface ReportTripInput {
  id: number;
  vehicleId: number;
  vehicleRegistration: string;
  vehicleName: string;
  driverId: number;
  driverName: string;
  driverUsername: string;
  startKm: number;
  endKm: number | null;
  distance: number | null;
  gapBeforeKm: number;
  startTime: Date | string;
  endTime: Date | string | null;
  status: TripStatus;
  isEstimated: boolean;
}

export interface VehicleReportRow {
  vehicleId: number;
  vehicleRegistration: string;
  vehicleName: string;
  tripCount: number;
  completedTrips: number;
  confirmedTrips: number;
  estimatedTrips: number;
  openTrips: number;
  confirmedKm: number;
  estimatedKm: number;
  totalKm: number;
  unassignedKm: number;
}

export interface DriverReportRow {
  driverId: number;
  driverName: string;
  driverUsername: string;
  tripCount: number;
  completedTrips: number;
  confirmedTrips: number;
  estimatedTrips: number;
  openTrips: number;
  confirmedKm: number;
  estimatedKm: number;
  totalKm: number;
}

export interface DateReportRow {
  date: string; // YYYY-MM-DD in Asia/Kolkata (trip start date)
  label: string;
  tripCount: number;
  completedTrips: number;
  confirmedTrips: number;
  estimatedTrips: number;
  openTrips: number;
  confirmedKm: number;
  estimatedKm: number;
  totalKm: number;
  unassignedKm: number;
}

export interface UnassignedGapEvent {
  tripId: number;
  vehicleId: number;
  vehicleRegistration: string;
  vehicleName: string;
  date: string; // YYYY-MM-DD in Asia/Kolkata
  startTime: string;
  toKm: number;
  fromKm: number;
  gapKm: number;
}

export interface TripReportResult {
  range: ReportDateRange;
  timezone: 'Asia/Kolkata';
  isDriverScoped: boolean;
  summary: {
    tripCount: number;
    completedTrips: number;
    confirmedTrips: number;
    estimatedTrips: number;
    openTrips: number;
    cancelledTripsExcluded: number;
    confirmedKm: number;
    estimatedKm: number;
    totalKm: number;
    unassignedKm: number;
  };
  byVehicle: VehicleReportRow[];
  byDriver: DriverReportRow[];
  byDate: DateReportRow[];
  unassignedEvents: UnassignedGapEvent[];
}

export function resolveReportDateRange(
  query: Partial<Pick<ReportQueryInput, 'period' | 'date' | 'month' | 'startDate' | 'endDate'>>
): ReportDateRange {
  const period = query.period ?? 'monthly';

  if (period === 'daily') {
    const targetDate = query.date ?? getTodayKolkataDateString();
    return {
      period,
      startDate: targetDate,
      endDate: targetDate,
      label: formatKolkataCalendarDate(targetDate),
    };
  }

  if (period === 'weekly') {
    const anchor = query.date ?? getTodayKolkataDateString();
    const { startDate, endDate } = getKolkataWeekRange(anchor);
    return {
      period,
      startDate,
      endDate,
      label: `${formatKolkataCalendarDate(startDate)} – ${formatKolkataCalendarDate(endDate)}`,
    };
  }

  if (period === 'custom') {
    const startDate = query.startDate ?? getTodayKolkataDateString();
    const endDate = query.endDate ?? startDate;
    return {
      period,
      startDate,
      endDate,
      label: `${formatKolkataCalendarDate(startDate)} – ${formatKolkataCalendarDate(endDate)}`,
    };
  }

  // monthly
  const targetMonth = query.month ?? getKolkataMonthString();
  const { startDate, endDate } = getKolkataMonthRange(targetMonth);
  return {
    period: 'monthly',
    startDate,
    endDate,
    label: `${formatKolkataCalendarDate(startDate)} – ${formatKolkataCalendarDate(endDate)}`,
  };
}

/**
 * Pure report builder.
 * - Filters & groups strictly by trip start date in Asia/Kolkata.
 * - Excludes CANCELLED trips from all trip counts, distance totals, and gaps.
 * - Separates Confirmed KM (isEstimated=false) from Estimated KM (isEstimated=true).
 * - Tracks unlogged/unassigned KM at vehicle/date/summary level, NEVER credited to any driver.
 */
export function buildTripReport(
  tripsInput: ReportTripInput[],
  options: {
    range: ReportDateRange;
    vehicleId?: number;
    driverId?: number;
    isDriverScoped?: boolean;
  }
): TripReportResult {
  const isDriverScoped = Boolean(options.isDriverScoped);
  const effectiveDriverId = options.driverId;
  const includeUnassignedGaps = !isDriverScoped && effectiveDriverId === undefined;

  let confirmedTrips = 0;
  let estimatedTrips = 0;
  let openTrips = 0;
  let cancelledTripsExcluded = 0;
  let confirmedKm = 0;
  let estimatedKm = 0;
  let unassignedKm = 0;

  const vehicleMap = new Map<number, VehicleReportRow>();
  const driverMap = new Map<number, DriverReportRow>();
  const dateMap = new Map<string, DateReportRow>();
  const unassignedEvents: UnassignedGapEvent[] = [];

  for (const trip of tripsInput) {
    if (options.vehicleId !== undefined && trip.vehicleId !== options.vehicleId) {
      continue;
    }
    if (effectiveDriverId !== undefined && trip.driverId !== effectiveDriverId) {
      continue;
    }

    const startDateIst = getKolkataDateString(trip.startTime);
    if (startDateIst < options.range.startDate || startDateIst > options.range.endDate) {
      continue;
    }

    if (trip.status === 'CANCELLED') {
      cancelledTripsExcluded += 1;
      continue;
    }

    const isCompleted = trip.status === 'COMPLETED';
    const tripDist =
      isCompleted && trip.distance !== null
        ? trip.distance
        : isCompleted && trip.endKm !== null
          ? Math.max(0, trip.endKm - trip.startKm)
          : 0;
    const isEst = isCompleted && trip.isEstimated;
    const isConf = isCompleted && !trip.isEstimated;
    const isOpen = trip.status === 'ACTIVE' || trip.status === 'AWAITING_READING';
    const gapKm = includeUnassignedGaps ? Math.max(0, trip.gapBeforeKm) : 0;

    if (isConf) {
      confirmedTrips += 1;
      confirmedKm += tripDist;
    } else if (isEst) {
      estimatedTrips += 1;
      estimatedKm += tripDist;
    } else if (isOpen) {
      openTrips += 1;
    }
    unassignedKm += gapKm;

    // Vehicle aggregation
    let vRow = vehicleMap.get(trip.vehicleId);
    if (!vRow) {
      vRow = {
        vehicleId: trip.vehicleId,
        vehicleRegistration: trip.vehicleRegistration,
        vehicleName: trip.vehicleName,
        tripCount: 0,
        completedTrips: 0,
        confirmedTrips: 0,
        estimatedTrips: 0,
        openTrips: 0,
        confirmedKm: 0,
        estimatedKm: 0,
        totalKm: 0,
        unassignedKm: 0,
      };
      vehicleMap.set(trip.vehicleId, vRow);
    }
    vRow.tripCount += 1;
    if (isConf) {
      vRow.confirmedTrips += 1;
      vRow.completedTrips += 1;
      vRow.confirmedKm += tripDist;
    } else if (isEst) {
      vRow.estimatedTrips += 1;
      vRow.completedTrips += 1;
      vRow.estimatedKm += tripDist;
    } else if (isOpen) {
      vRow.openTrips += 1;
    }
    vRow.totalKm = vRow.confirmedKm + vRow.estimatedKm;
    vRow.unassignedKm += gapKm;

    // Driver aggregation — unlogged/unassigned gap is NEVER credited to a driver
    let dRow = driverMap.get(trip.driverId);
    if (!dRow) {
      dRow = {
        driverId: trip.driverId,
        driverName: trip.driverName,
        driverUsername: trip.driverUsername,
        tripCount: 0,
        completedTrips: 0,
        confirmedTrips: 0,
        estimatedTrips: 0,
        openTrips: 0,
        confirmedKm: 0,
        estimatedKm: 0,
        totalKm: 0,
      };
      driverMap.set(trip.driverId, dRow);
    }
    dRow.tripCount += 1;
    if (isConf) {
      dRow.confirmedTrips += 1;
      dRow.completedTrips += 1;
      dRow.confirmedKm += tripDist;
    } else if (isEst) {
      dRow.estimatedTrips += 1;
      dRow.completedTrips += 1;
      dRow.estimatedKm += tripDist;
    } else if (isOpen) {
      dRow.openTrips += 1;
    }
    dRow.totalKm = dRow.confirmedKm + dRow.estimatedKm;

    // Date-wise aggregation by IST trip start date
    let dateRow = dateMap.get(startDateIst);
    if (!dateRow) {
      dateRow = {
        date: startDateIst,
        label: formatKolkataCalendarDate(startDateIst),
        tripCount: 0,
        completedTrips: 0,
        confirmedTrips: 0,
        estimatedTrips: 0,
        openTrips: 0,
        confirmedKm: 0,
        estimatedKm: 0,
        totalKm: 0,
        unassignedKm: 0,
      };
      dateMap.set(startDateIst, dateRow);
    }
    dateRow.tripCount += 1;
    if (isConf) {
      dateRow.confirmedTrips += 1;
      dateRow.completedTrips += 1;
      dateRow.confirmedKm += tripDist;
    } else if (isEst) {
      dateRow.estimatedTrips += 1;
      dateRow.completedTrips += 1;
      dateRow.estimatedKm += tripDist;
    } else if (isOpen) {
      dateRow.openTrips += 1;
    }
    dateRow.totalKm = dateRow.confirmedKm + dateRow.estimatedKm;
    dateRow.unassignedKm += gapKm;

    if (gapKm > 0) {
      unassignedEvents.push({
        tripId: trip.id,
        vehicleId: trip.vehicleId,
        vehicleRegistration: trip.vehicleRegistration,
        vehicleName: trip.vehicleName,
        date: startDateIst,
        startTime: new Date(trip.startTime).toISOString(),
        fromKm: Math.max(0, trip.startKm - gapKm),
        toKm: trip.startKm,
        gapKm,
      });
    }
  }

  const byVehicle = Array.from(vehicleMap.values()).sort(
    (a, b) => b.totalKm - a.totalKm || a.vehicleRegistration.localeCompare(b.vehicleRegistration)
  );

  const byDriver = Array.from(driverMap.values()).sort(
    (a, b) => b.totalKm - a.totalKm || a.driverName.localeCompare(b.driverName)
  );

  const byDate = Array.from(dateMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  unassignedEvents.sort(
    (a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime)
  );

  return {
    range: options.range,
    timezone: 'Asia/Kolkata',
    isDriverScoped,
    summary: {
      tripCount: confirmedTrips + estimatedTrips + openTrips,
      completedTrips: confirmedTrips + estimatedTrips,
      confirmedTrips,
      estimatedTrips,
      openTrips,
      cancelledTripsExcluded,
      confirmedKm,
      estimatedKm,
      totalKm: confirmedKm + estimatedKm,
      unassignedKm,
    },
    byVehicle,
    byDriver,
    byDate,
    unassignedEvents,
  };
}

export async function generateTripReport(
  database: AppDatabase,
  actor: TripActor,
  query: ReportQueryInput,
  options: { driverScopedOnly?: boolean } = {}
): Promise<TripReportResult> {
  const isDriverScoped = Boolean(options.driverScopedOnly);
  if (!isDriverScoped && actor.role !== 'ADMIN') {
    throw new ForbiddenError('Only administrators can view fleet-wide reports.');
  }
  if (isDriverScoped && query.driverId !== undefined && query.driverId !== actor.id) {
    throw new ForbiddenError('Drivers can only view their own distance reports.');
  }

  const range = resolveReportDateRange(query);
  const utcStart = kolkataStartOfDayUtc(range.startDate);
  const utcEnd = kolkataEndOfDayUtc(range.endDate);

  const conditions: SQL[] = [gte(trips.startTime, utcStart), lte(trips.startTime, utcEnd)];

  if (query.vehicleId !== undefined) {
    conditions.push(eq(trips.vehicleId, query.vehicleId));
  }
  const effectiveDriverId = isDriverScoped ? actor.id : query.driverId;
  if (effectiveDriverId !== undefined) {
    conditions.push(eq(trips.driverId, effectiveDriverId));
  }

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
      .where(and(...conditions))
      .orderBy(desc(trips.startTime), desc(trips.id)),
    getSettings(database),
  ]);

  const hydrated = await hydrateTrips(database, rows, appSettings.incompleteTripHours);

  return buildTripReport(hydrated, {
    range,
    vehicleId: query.vehicleId,
    driverId: effectiveDriverId,
    isDriverScoped,
  });
}

export function generateTripsCsv(tripsList: TripWithRelations[], options?: { driverScoped?: boolean }): string {
  const isDriverScoped = Boolean(options?.driverScoped);

  const headers = [
    'Trip ID',
    'Start Date (IST)',
    'Start Time (IST)',
    'End Time (IST)',
    'Vehicle Reg',
    'Vehicle Name',
    'Driver Name',
    'Driver Username',
    'Purpose',
    'Start KM',
    'End KM',
    'Distance (KM)',
    ...(isDriverScoped ? [] : ['Gap Before (KM)', 'Unassigned After (KM)']),
    'Status',
    'Reading Type',
    'Closed By',
    'Closure Reason',
  ];

  const rows = tripsList.map((t) => {
    const readingType =
      t.status === 'CANCELLED'
        ? 'Cancelled (Excluded)'
        : t.status !== 'COMPLETED'
          ? 'Open'
          : t.isEstimated
            ? 'Estimated'
            : 'Confirmed';

    return [
      t.id,
      getKolkataDateString(t.startTime),
      formatKolkataDateTime(t.startTime),
      t.endTime ? formatKolkataDateTime(t.endTime) : '',
      t.vehicleRegistration,
      t.vehicleName,
      t.driverName,
      t.driverUsername,
      t.purpose,
      t.startKm,
      t.endKm ?? '',
      t.distance ?? '',
      ...(isDriverScoped ? [] : [t.gapBeforeKm, t.unassignedAfterKm]),
      t.status,
      readingType,
      t.closedByName ?? '',
      t.closureReason ?? '',
    ];
  });

  return buildCsv(headers, rows);
}

export function generateReportCsv(
  report: TripReportResult,
  section: 'all' | 'vehicle' | 'driver' | 'date' = 'all'
): string {
  const headers: string[] = [
    'Section',
    'Key',
    'Name / Period',
    'Valid Trips',
    'Completed Trips',
    'Confirmed Trips',
    'Estimated Trips',
    'Open Trips',
    'Confirmed KM',
    'Estimated KM',
    'Total Driven KM',
    'Unlogged / Unassigned KM (No Driver)',
  ];

  const rows: Array<Array<unknown>> = [];

  if (section === 'all') {
    rows.push([
      'SUMMARY',
      `${report.range.startDate} to ${report.range.endDate}`,
      `${report.range.period.toUpperCase()} (${report.range.label}) · Cancelled Excluded: ${report.summary.cancelledTripsExcluded}`,
      report.summary.tripCount,
      report.summary.completedTrips,
      report.summary.confirmedTrips,
      report.summary.estimatedTrips,
      report.summary.openTrips,
      report.summary.confirmedKm,
      report.summary.estimatedKm,
      report.summary.totalKm,
      report.isDriverScoped ? '' : report.summary.unassignedKm,
    ]);
  }

  if (section === 'all' || section === 'vehicle') {
    for (const v of report.byVehicle) {
      rows.push([
        'VEHICLE',
        v.vehicleRegistration,
        v.vehicleName,
        v.tripCount,
        v.completedTrips,
        v.confirmedTrips,
        v.estimatedTrips,
        v.openTrips,
        v.confirmedKm,
        v.estimatedKm,
        v.totalKm,
        report.isDriverScoped ? '' : v.unassignedKm,
      ]);
    }
  }

  if (!report.isDriverScoped && (section === 'all' || section === 'driver')) {
    for (const d of report.byDriver) {
      rows.push([
        'DRIVER',
        d.driverUsername,
        d.driverName,
        d.tripCount,
        d.completedTrips,
        d.confirmedTrips,
        d.estimatedTrips,
        d.openTrips,
        d.confirmedKm,
        d.estimatedKm,
        d.totalKm,
        '0 (Not credited to driver)',
      ]);
    }
  }

  if (section === 'all' || section === 'date') {
    for (const day of report.byDate) {
      rows.push([
        'DATE (IST START)',
        day.date,
        day.label,
        day.tripCount,
        day.completedTrips,
        day.confirmedTrips,
        day.estimatedTrips,
        day.openTrips,
        day.confirmedKm,
        day.estimatedKm,
        day.totalKm,
        report.isDriverScoped ? '' : day.unassignedKm,
      ]);
    }
  }

  return buildCsv(headers, rows);
}
