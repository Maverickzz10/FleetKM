import { describe, expect, it } from 'vitest';
import { buildCsv, sanitizeCsvCell, sanitizeCsvFilename } from '../lib/csv.ts';
import {
  getKolkataDateString,
  getKolkataMonthRange,
  getKolkataWeekRange,
} from '../lib/dateTime.ts';
import {
  buildTripReport,
  generateReportCsv,
  generateTripsCsv,
  resolveReportDateRange,
  type ReportTripInput,
} from '../services/reportService.ts';
import type { TripWithRelations } from '../services/tripService.ts';
import {
  adminTripHistoryQuerySchema,
  driverTripHistoryQuerySchema,
  reportQuerySchema,
} from '../shared/schemas/report.ts';

function buildSampleTrips(): ReportTripInput[] {
  return [
    // Trip 1: Midnight crossing in Asia/Kolkata:
    // Starts 2026-12-01 23:30 IST (= 2026-12-01T18:00:00.000Z)
    // Ends   2026-12-02 01:15 IST (= 2026-12-01T19:45:00.000Z)
    // Must be credited entirely to trip start date 2026-12-01 IST!
    {
      id: 101,
      vehicleId: 1,
      vehicleRegistration: 'MH12AB1001',
      vehicleName: 'Family Innova',
      driverId: 10,
      driverName: 'Asha Driver',
      driverUsername: 'asha',
      startKm: 25000,
      endKm: 25120,
      distance: 120,
      gapBeforeKm: 0,
      startTime: new Date('2026-12-01T18:00:00.000Z'),
      endTime: new Date('2026-12-01T19:45:00.000Z'),
      status: 'COMPLETED',
      isEstimated: false,
    },
    // Trip 2: Cancelled trip on 2026-12-01 20:00 IST — MUST be excluded from totals and counts
    {
      id: 102,
      vehicleId: 1,
      vehicleRegistration: 'MH12AB1001',
      vehicleName: 'Family Innova',
      driverId: 20,
      driverName: 'Bala Driver',
      driverUsername: 'bala',
      startKm: 25120,
      endKm: null,
      distance: null,
      gapBeforeKm: 0,
      startTime: new Date('2026-12-01T14:30:00.000Z'),
      endTime: new Date('2026-12-01T14:40:00.000Z'),
      status: 'CANCELLED',
      isEstimated: false,
    },
    // Trip 3: Starts 2026-12-02 09:00 IST with a 50 km unlogged/unassigned gap (25120 -> 25170)
    // Closed as Estimated (25170 -> 25270 = 100 km Estimated)
    {
      id: 103,
      vehicleId: 1,
      vehicleRegistration: 'MH12AB1001',
      vehicleName: 'Family Innova',
      driverId: 20,
      driverName: 'Bala Driver',
      driverUsername: 'bala',
      startKm: 25170,
      endKm: 25270,
      distance: 100,
      gapBeforeKm: 50,
      startTime: new Date('2026-12-02T03:30:00.000Z'),
      endTime: new Date('2026-12-02T05:30:00.000Z'),
      status: 'COMPLETED',
      isEstimated: true,
    },
    // Trip 4: Starts 2026-12-02 00:30 IST (= 2026-12-01T19:00:00.000Z, which is Dec 1 in UTC!)
    // Verifies IST conversion assigns it to 2026-12-02, not 2026-12-01.
    {
      id: 104,
      vehicleId: 2,
      vehicleRegistration: 'MH14CD2002',
      vehicleName: 'City Sedan',
      driverId: 10,
      driverName: 'Asha Driver',
      driverUsername: 'asha',
      startKm: 10000,
      endKm: 10080,
      distance: 80,
      gapBeforeKm: 0,
      startTime: new Date('2026-12-01T19:00:00.000Z'),
      endTime: new Date('2026-12-01T20:15:00.000Z'),
      status: 'COMPLETED',
      isEstimated: false,
    },
  ];
}

describe('Step 7 Asia/Kolkata date helpers & query schemas', () => {
  it('converts UTC instants around midnight IST into exact Asia/Kolkata calendar dates', () => {
    // 2026-12-01T18:00:00Z = 2026-12-01 23:30 IST
    expect(getKolkataDateString('2026-12-01T18:00:00.000Z')).toBe('2026-12-01');
    // 2026-12-01T18:30:00Z = 2026-12-02 00:00 IST
    expect(getKolkataDateString('2026-12-01T18:30:00.000Z')).toBe('2026-12-02');
    // 2026-12-01T19:00:00Z = 2026-12-02 00:30 IST
    expect(getKolkataDateString('2026-12-01T19:00:00.000Z')).toBe('2026-12-02');
  });

  it('computes Monday-Sunday week ranges and calendar month ranges', () => {
    // 2026-12-02 is a Wednesday -> week is Mon 2026-11-30 .. Sun 2026-12-06
    expect(getKolkataWeekRange('2026-12-02')).toEqual({
      startDate: '2026-11-30',
      endDate: '2026-12-06',
    });
    expect(getKolkataMonthRange('2026-02')).toEqual({
      startDate: '2026-02-01',
      endDate: '2026-02-28',
    });
    expect(getKolkataMonthRange('2024-02')).toEqual({
      startDate: '2024-02-01',
      endDate: '2024-02-29',
    });
  });

  it('validates trip history and report filter schemas', () => {
    expect(
      adminTripHistoryQuerySchema.safeParse({
        status: 'COMPLETED',
        vehicleId: '1',
        driverId: '2',
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        page: '2',
        pageSize: '25',
      }).success
    ).toBe(true);

    expect(
      adminTripHistoryQuerySchema.safeParse({
        startDate: '2026-12-10',
        endDate: '2026-12-01',
      }).success
    ).toBe(false);

    expect(driverTripHistoryQuerySchema.safeParse({ page: 1, pageSize: 10 }).success).toBe(true);

    expect(reportQuerySchema.safeParse({ period: 'custom' }).success).toBe(false);
    expect(
      reportQuerySchema.safeParse({
        period: 'custom',
        startDate: '2026-12-01',
        endDate: '2026-12-05',
      }).success
    ).toBe(true);
  });
});

describe('Step 7 Report totals: midnight crossing, cancelled trip, Estimated trip, and gap', () => {
  const sampleTrips = buildSampleTrips();

  it('computes accurate custom/monthly totals separating Confirmed, Estimated, and Unassigned KM without crediting gaps to any driver', () => {
    const range = resolveReportDateRange({
      period: 'custom',
      startDate: '2026-12-01',
      endDate: '2026-12-02',
    });
    const report = buildTripReport(sampleTrips, { range });

    expect(report.summary).toEqual({
      tripCount: 3, // Cancelled trip 102 is excluded
      completedTrips: 3,
      confirmedTrips: 2, // Trips 101 & 104
      estimatedTrips: 1, // Trip 103
      openTrips: 0,
      cancelledTripsExcluded: 1,
      confirmedKm: 200, // 120 + 80
      estimatedKm: 100, // 100
      totalKm: 300, // 200 + 100
      unassignedKm: 50, // Gap 25120 -> 25170
    });

    // Vehicle-wise breakdown
    expect(report.byVehicle).toEqual([
      {
        vehicleId: 1,
        vehicleRegistration: 'MH12AB1001',
        vehicleName: 'Family Innova',
        tripCount: 2,
        completedTrips: 2,
        confirmedTrips: 1,
        estimatedTrips: 1,
        openTrips: 0,
        confirmedKm: 120,
        estimatedKm: 100,
        totalKm: 220,
        unassignedKm: 50,
      },
      {
        vehicleId: 2,
        vehicleRegistration: 'MH14CD2002',
        vehicleName: 'City Sedan',
        tripCount: 1,
        completedTrips: 1,
        confirmedTrips: 1,
        estimatedTrips: 0,
        openTrips: 0,
        confirmedKm: 80,
        estimatedKm: 0,
        totalKm: 80,
        unassignedKm: 0,
      },
    ]);

    // Driver-wise breakdown: 50 km gap is NOT credited to Asha or Bala
    expect(report.byDriver).toEqual([
      {
        driverId: 10,
        driverName: 'Asha Driver',
        driverUsername: 'asha',
        tripCount: 2,
        completedTrips: 2,
        confirmedTrips: 2,
        estimatedTrips: 0,
        openTrips: 0,
        confirmedKm: 200,
        estimatedKm: 0,
        totalKm: 200,
      },
      {
        driverId: 20,
        driverName: 'Bala Driver',
        driverUsername: 'bala',
        tripCount: 1,
        completedTrips: 1,
        confirmedTrips: 0,
        estimatedTrips: 1,
        openTrips: 0,
        confirmedKm: 0,
        estimatedKm: 100,
        totalKm: 100,
      },
    ]);
    const totalCreditedToDrivers = report.byDriver.reduce((sum, d) => sum + d.totalKm, 0);
    expect(totalCreditedToDrivers).toBe(300);
    expect(totalCreditedToDrivers + report.summary.unassignedKm).toBe(350);

    // Date-wise breakdown (by IST trip start date):
    // Dec 01 has ONLY Trip 101 (midnight-crossing 120 km), NOT Trip 104 (00:30 IST Dec 02) and NOT cancelled Trip 102
    // Dec 02 has Trip 103 (100 km Est + 50 km gap) + Trip 104 (80 km Conf)
    expect(report.byDate).toHaveLength(2);
    expect(report.byDate[0]).toMatchObject({
      date: '2026-12-01',
      tripCount: 1,
      confirmedTrips: 1,
      estimatedTrips: 0,
      confirmedKm: 120,
      estimatedKm: 0,
      totalKm: 120,
      unassignedKm: 0,
    });
    expect(report.byDate[1]).toMatchObject({
      date: '2026-12-02',
      tripCount: 2,
      confirmedTrips: 1,
      estimatedTrips: 1,
      confirmedKm: 80,
      estimatedKm: 100,
      totalKm: 180,
      unassignedKm: 50,
    });

    // Gap audit details
    expect(report.unassignedEvents).toEqual([
      {
        tripId: 103,
        vehicleId: 1,
        vehicleRegistration: 'MH12AB1001',
        vehicleName: 'Family Innova',
        date: '2026-12-02',
        startTime: '2026-12-02T03:30:00.000Z',
        fromKm: 25120,
        toKm: 25170,
        gapKm: 50,
      },
    ]);
  });

  it('credits a midnight-crossing trip strictly to its start date in daily reports', () => {
    const dec1Report = buildTripReport(sampleTrips, {
      range: resolveReportDateRange({ period: 'daily', date: '2026-12-01' }),
    });
    expect(dec1Report.summary.tripCount).toBe(1);
    expect(dec1Report.summary.confirmedKm).toBe(120);
    expect(dec1Report.summary.estimatedKm).toBe(0);
    expect(dec1Report.summary.cancelledTripsExcluded).toBe(1);

    const dec2Report = buildTripReport(sampleTrips, {
      range: resolveReportDateRange({ period: 'daily', date: '2026-12-02' }),
    });
    expect(dec2Report.summary.tripCount).toBe(2);
    expect(dec2Report.summary.confirmedKm).toBe(80);
    expect(dec2Report.summary.estimatedKm).toBe(100);
    expect(dec2Report.summary.unassignedKm).toBe(50);
  });

  it('supports weekly and monthly groupings and hides unassigned gaps when scoped to a driver', () => {
    const weekly = buildTripReport(sampleTrips, {
      range: resolveReportDateRange({ period: 'weekly', date: '2026-12-03' }),
    });
    expect(weekly.range.startDate).toBe('2026-11-30');
    expect(weekly.range.endDate).toBe('2026-12-06');
    expect(weekly.summary.totalKm).toBe(300);

    const driverOnly = buildTripReport(sampleTrips, {
      range: resolveReportDateRange({ period: 'monthly', month: '2026-12' }),
      driverId: 20,
      isDriverScoped: true,
    });
    expect(driverOnly.summary.tripCount).toBe(1);
    expect(driverOnly.summary.estimatedKm).toBe(100);
    expect(driverOnly.summary.unassignedKm).toBe(0);
    expect(driverOnly.unassignedEvents).toEqual([]);
    expect(driverOnly.byDriver).toHaveLength(1);
    expect(driverOnly.byDriver[0].driverId).toBe(20);
  });
});

describe('Step 7 CSV Formula Injection Protection & Exports', () => {
  it('neutralizes all dangerous spreadsheet formula prefixes and escapes quotes/commas', () => {
    expect(sanitizeCsvCell('=SUM(A1:A10)')).toBe('"\'=SUM(A1:A10)"');
    expect(sanitizeCsvCell('+cmd|\' /C calc\'!A0')).toBe('"\'+cmd|\' /C calc\'!A0"');
    expect(sanitizeCsvCell('-2+3')).toBe('"\'-2+3"');
    expect(sanitizeCsvCell('@SUM(1,2)')).toBe('"\'@SUM(1,2)"');
    expect(sanitizeCsvCell('\t=1+1')).toBe('"\'\t=1+1"');
    expect(sanitizeCsvCell('\r=1+1')).toBe('"\'\r=1+1"');
    expect(sanitizeCsvCell('   =HYPERLINK("http://evil.com")')).toBe(
      '"\'   =HYPERLINK(""http://evil.com"")"'
    );
    expect(sanitizeCsvCell('Normal "Airport, Trip"')).toBe('"Normal ""Airport, Trip"""');
    expect(sanitizeCsvCell(25150)).toBe('25150');
    expect(sanitizeCsvCell(null)).toBe('');

    expect(sanitizeCsvFilename('../../../etc/passwd')).toBe('.._.._.._etc_passwd.csv');
    expect(sanitizeCsvFilename('fleet-report-2026-12.csv')).toBe('fleet-report-2026-12.csv');
  });

  it('builds CSV exports for trips and reports with formula payloads safely neutralized', () => {
    const maliciousTrip: TripWithRelations = {
      id: 99,
      vehicleId: 1,
      driverId: 10,
      startKm: 25000,
      endKm: 25100,
      distance: 100,
      gapBeforeKm: 0,
      unassignedAfterKm: 0,
      startTime: new Date('2026-12-01T18:00:00.000Z'),
      endTime: new Date('2026-12-01T19:45:00.000Z'),
      confirmedAt: new Date('2026-12-01T19:45:00.000Z'),
      purpose: '=CMD|" /C calc"!A0',
      status: 'COMPLETED',
      closedByUserId: 10,
      closedByName: '+Evil Closer',
      closureType: 'ORIGINAL_DRIVER',
      closureReason: '@alert(1)',
      isEstimated: false,
      needsReview: false,
      nextTripId: null,
      driverAckStatus: 'CONFIRMED',
      driverAckAt: null,
      takeoverPhotoPath: null,
      closurePhotoPath: null,
      clientRequestId: null,
      hasPhoto: false,
      isOverdueIncomplete: false,
      vehicleRegistration: 'MH12AB1001',
      vehicleName: 'Family Innova',
      vehicleCurrentKm: 25100,
      driverName: '-AdminSpoof',
      driverUsername: 'asha',
      createdAt: new Date('2026-12-01T18:00:00.000Z'),
      updatedAt: new Date('2026-12-01T19:45:00.000Z'),
    };

    const tripsCsv = generateTripsCsv([maliciousTrip]);
    expect(tripsCsv).toContain('"\'=CMD|"" /C calc""!A0"');
    expect(tripsCsv).toContain('"\'+Evil Closer"');
    expect(tripsCsv).toContain('"\'@alert(1)"');
    expect(tripsCsv).toContain('"\'-AdminSpoof"');
    expect(tripsCsv).toContain('2026-12-01');

    const report = buildTripReport(buildSampleTrips(), {
      range: resolveReportDateRange({
        period: 'custom',
        startDate: '2026-12-01',
        endDate: '2026-12-02',
      }),
    });
    const reportCsv = generateReportCsv(report, 'all');
    expect(reportCsv).toContain('SUMMARY');
    expect(reportCsv).toContain('VEHICLE,MH12AB1001');
    expect(reportCsv).toContain('DRIVER,asha');
    expect(reportCsv).toContain('DATE (IST START),2026-12-01');
    expect(reportCsv).toContain('0 (Not credited to driver)');

    const sampleCsv = buildCsv(['Col1', 'Col2'], [['=1+1', 'Safe']]);
    expect(sampleCsv).toBe('Col1,Col2\r\n"\'=1+1",Safe\r\n');
  });
});
