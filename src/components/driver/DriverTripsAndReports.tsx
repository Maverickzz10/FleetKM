import { useCallback, useEffect, useState } from 'react';
import { Camera, ChevronLeft, ChevronRight, Download, RotateCcw } from 'lucide-react';
import {
  ApiError,
  apiRequest,
  downloadAuthorizedCsv,
  type DriverVehicleItem,
  type PaginationInfo,
  type ReportPeriod,
  type TripHistoryResponse,
  type TripItem,
  type TripReportData,
  type TripStatus,
} from '../../lib/api';
import {
  formatKolkataDateTime,
  getKolkataMonthString,
  getTodayKolkataDateString,
} from '../../lib/dateTime';
import { Button } from '../ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Input } from '../ui/input';
import { Label } from '../ui/label';

type DriverTripStatusFilter = 'ALL' | 'INCOMPLETE' | TripStatus;

const STATUS_OPTIONS: Array<{ value: DriverTripStatusFilter; label: string }> = [
  { value: 'ALL', label: 'All' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'AWAITING_READING', label: 'Awaiting Reading' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

const PERIOD_OPTIONS: Array<{ value: ReportPeriod; label: string }> = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'custom', label: 'Custom' },
];

function formatStatusText(status: TripStatus): string {
  switch (status) {
    case 'ACTIVE':
      return 'Active';
    case 'AWAITING_READING':
      return 'Awaiting Reading';
    case 'COMPLETED':
      return 'Completed';
    case 'CANCELLED':
      return 'Cancelled';
  }
}

interface DriverTripsAndReportsProps {
  token: string;
  vehicles: DriverVehicleItem[];
  incompleteTripHours: number;
  refreshSignal: number;
  ackBusyTripId: number | null;
  onAcknowledgeEstimate: (trip: TripItem, choice: 'CONFIRMED' | 'DONT_REMEMBER') => Promise<void>;
  onSelectEndTrip: (trip: TripItem) => void;
  onSelectAwaitingTrip: (trip: TripItem) => void;
  onSelectCancelTrip: (trip: TripItem) => void;
  onSelectDisputeTrip: (trip: TripItem) => void;
  onSelectPhotoTrip: (trip: TripItem) => void;
  onNavigateVehicles: () => void;
}

export function DriverTripsAndReports({
  token,
  vehicles,
  incompleteTripHours,
  refreshSignal,
  ackBusyTripId,
  onAcknowledgeEstimate,
  onSelectEndTrip,
  onSelectAwaitingTrip,
  onSelectCancelTrip,
  onSelectDisputeTrip,
  onSelectPhotoTrip,
  onNavigateVehicles,
}: DriverTripsAndReportsProps) {
  const todayIst = getTodayKolkataDateString();
  const currentMonthIst = getKolkataMonthString();

  // Personal Report state
  const [period, setPeriod] = useState<ReportPeriod>('monthly');
  const [anchorDate, setAnchorDate] = useState<string>(todayIst);
  const [month, setMonth] = useState<string>(currentMonthIst);
  const [reportStartDate, setReportStartDate] = useState<string>(todayIst);
  const [reportEndDate, setReportEndDate] = useState<string>(todayIst);
  const [reportVehicleId, setReportVehicleId] = useState<string>('');
  const [report, setReport] = useState<TripReportData | null>(null);
  const [isReportLoading, setIsReportLoading] = useState<boolean>(true);
  const [reportError, setReportError] = useState<string | null>(null);

  // Paginated Trip History state
  const [statusFilter, setStatusFilter] = useState<DriverTripStatusFilter>('ALL');
  const [vehicleFilter, setVehicleFilter] = useState<string>('');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(10);
  const [trips, setTrips] = useState<TripItem[]>([]);
  const [pagination, setPagination] = useState<PaginationInfo>({
    page: 1,
    pageSize: 10,
    totalCount: 0,
    totalPages: 1,
  });
  const [isTripsLoading, setIsTripsLoading] = useState<boolean>(true);
  const [tripsError, setTripsError] = useState<string | null>(null);
  const [isExportingTrips, setIsExportingTrips] = useState<boolean>(false);
  const [isExportingReport, setIsExportingReport] = useState<boolean>(false);

  const buildReportParams = useCallback(
    (includeSectionAll?: boolean) => {
      const params = new URLSearchParams();
      params.set('period', period);
      if (period === 'daily' || period === 'weekly') {
        params.set('date', anchorDate);
      } else if (period === 'monthly') {
        params.set('month', month);
      } else {
        params.set('startDate', reportStartDate);
        params.set('endDate', reportEndDate);
      }
      if (reportVehicleId) params.set('vehicleId', reportVehicleId);
      if (includeSectionAll) params.set('section', 'all');
      return params;
    },
    [period, anchorDate, month, reportStartDate, reportEndDate, reportVehicleId]
  );

  const loadPersonalReport = useCallback(async () => {
    if (period === 'custom' && (!reportStartDate || !reportEndDate || reportStartDate > reportEndDate)) {
      setReportError('Select valid start and end dates with start date before end date.');
      setIsReportLoading(false);
      return;
    }
    setIsReportLoading(true);
    setReportError(null);
    try {
      const params = buildReportParams();
      const res = await apiRequest<{ report: TripReportData }>(
        `/api/driver/reports?${params.toString()}`,
        { token }
      );
      setReport(res.report);
    } catch (err) {
      setReportError(err instanceof ApiError ? err.message : 'Unable to load your distance summary.');
    } finally {
      setIsReportLoading(false);
    }
  }, [token, period, reportStartDate, reportEndDate, buildReportParams]);

  const buildHistoryParams = useCallback(
    (includePaging: boolean) => {
      const params = new URLSearchParams();
      params.set('status', statusFilter);
      if (vehicleFilter) params.set('vehicleId', vehicleFilter);
      if (startDate) params.set('startDate', startDate);
      if (endDate) params.set('endDate', endDate);
      if (includePaging) {
        params.set('page', String(page));
        params.set('pageSize', String(pageSize));
      }
      return params;
    },
    [statusFilter, vehicleFilter, startDate, endDate, page, pageSize]
  );

  const loadMyTrips = useCallback(async () => {
    if (startDate && endDate && startDate > endDate) {
      setTripsError('Start date cannot be after end date.');
      setIsTripsLoading(false);
      return;
    }
    setIsTripsLoading(true);
    setTripsError(null);
    try {
      const params = buildHistoryParams(true);
      const res = await apiRequest<TripHistoryResponse>(
        `/api/driver/trips?${params.toString()}`,
        { token }
      );
      setTrips(res.trips);
      setPagination(res.pagination);
    } catch (err) {
      setTripsError(err instanceof ApiError ? err.message : 'Unable to load your trip history.');
    } finally {
      setIsTripsLoading(false);
    }
  }, [token, buildHistoryParams, startDate, endDate]);

  useEffect(() => {
    void loadPersonalReport();
  }, [loadPersonalReport, refreshSignal]);

  useEffect(() => {
    void loadMyTrips();
  }, [loadMyTrips, refreshSignal]);

  const handleExportTripsCsv = async () => {
    if (isExportingTrips) return;
    if (startDate && endDate && startDate > endDate) {
      setTripsError('Start date cannot be after end date.');
      return;
    }
    setIsExportingTrips(true);
    setTripsError(null);
    try {
      const params = buildHistoryParams(false);
      await downloadAuthorizedCsv(
        token,
        `/api/driver/trips/export?${params.toString()}`,
        'my-trips.csv'
      );
    } catch (err) {
      setTripsError(err instanceof ApiError ? err.message : 'Unable to export your trips CSV.');
    } finally {
      setIsExportingTrips(false);
    }
  };

  const handleExportReportCsv = async () => {
    if (isExportingReport) return;
    setIsExportingReport(true);
    setReportError(null);
    try {
      const params = buildReportParams(true);
      await downloadAuthorizedCsv(
        token,
        `/api/driver/reports/export?${params.toString()}`,
        `my-report-${period}.csv`
      );
    } catch (err) {
      setReportError(err instanceof ApiError ? err.message : 'Unable to export summary CSV.');
    } finally {
      setIsExportingReport(false);
    }
  };

  const hasHistoryFilters =
    statusFilter !== 'ALL' || vehicleFilter !== '' || startDate !== '' || endDate !== '';

  const resetHistoryFilters = () => {
    setStatusFilter('ALL');
    setVehicleFilter('');
    setStartDate('');
    setEndDate('');
    setPage(1);
  };

  const startEntry = pagination.totalCount === 0 ? 0 : (pagination.page - 1) * pagination.pageSize + 1;
  const endEntry = Math.min(pagination.totalCount, pagination.page * pagination.pageSize);

  return (
    <div className="space-y-6">
      {/* Personal Distance Summary Card */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <CardTitle className="text-base">My Distance Summary</CardTitle>
            <CardDescription>
              Only your own trips grouped by trip start date (Asia/Kolkata). Cancelled trips are
              excluded.
            </CardDescription>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="whitespace-nowrap shrink-0 self-start sm:self-auto"
            disabled={isExportingReport || isReportLoading}
            onClick={() => void handleExportReportCsv()}
          >
            <Download className="w-4 h-4" />
            <span>{isExportingReport ? 'Exporting...' : 'Export Summary CSV'}</span>
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {PERIOD_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setPeriod(opt.value)}
                  className={`min-h-[34px] px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    period === opt.value
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {(period === 'daily' || period === 'weekly') && (
              <div className="space-y-1">
                <Label htmlFor="driver-report-date">
                  {period === 'daily' ? 'Date (IST)' : 'Week Containing (IST)'}
                </Label>
                <Input
                  id="driver-report-date"
                  type="date"
                  value={anchorDate}
                  onChange={(e) => setAnchorDate(e.target.value)}
                />
              </div>
            )}
            {period === 'monthly' && (
              <div className="space-y-1">
                <Label htmlFor="driver-report-month">Month (IST)</Label>
                <Input
                  id="driver-report-month"
                  type="month"
                  value={month}
                  onChange={(e) => setMonth(e.target.value)}
                />
              </div>
            )}
            {period === 'custom' && (
              <>
                <div className="space-y-1">
                  <Label htmlFor="driver-report-start">Start Date (IST)</Label>
                  <Input
                    id="driver-report-start"
                    type="date"
                    value={reportStartDate}
                    onChange={(e) => setReportStartDate(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="driver-report-end">End Date (IST)</Label>
                  <Input
                    id="driver-report-end"
                    type="date"
                    value={reportEndDate}
                    onChange={(e) => setReportEndDate(e.target.value)}
                  />
                </div>
              </>
            )}

            <div className="space-y-1">
              <Label htmlFor="driver-report-vehicle">Vehicle</Label>
              <select
                id="driver-report-vehicle"
                value={reportVehicleId}
                onChange={(e) => setReportVehicleId(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
              >
                <option value="">All vehicles</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={String(v.id)}>
                    {v.registrationNumber} · {v.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {reportError && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
            >
              {reportError}
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-1">
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <div className="text-xs text-slate-500">Confirmed KM</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700">
                {isReportLoading
                  ? '—'
                  : `${(report?.summary.confirmedKm ?? 0).toLocaleString('en-IN')} km`}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                {isReportLoading ? '—' : `${report?.summary.confirmedTrips ?? 0} trips`}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <div className="text-xs text-slate-500">Estimated KM</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700">
                {isReportLoading
                  ? '—'
                  : `${(report?.summary.estimatedKm ?? 0).toLocaleString('en-IN')} km`}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                {isReportLoading ? '—' : `${report?.summary.estimatedTrips ?? 0} trips`}
              </div>
            </div>

            <div className="col-span-2 sm:col-span-1 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <div className="text-xs text-slate-500">Total Driven KM</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
                {isReportLoading
                  ? '—'
                  : `${(report?.summary.totalKm ?? 0).toLocaleString('en-IN')} km`}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                {isReportLoading ? '—' : `${report?.summary.tripCount ?? 0} valid trips`}
              </div>
            </div>
          </div>

          {!isReportLoading && report && report.byDate.length > 0 && (
            <div className="pt-2 border-t border-slate-100">
              <div className="text-xs font-medium text-slate-600 mb-2">
                By Trip Start Date ({report.range.label})
              </div>
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {report.byDate.map((day) => (
                  <div
                    key={day.date}
                    className="px-3.5 py-2 flex items-center justify-between gap-3 text-xs font-mono tabular-nums"
                  >
                    <span className="font-sans font-medium text-slate-800">{day.label}</span>
                    <div className="text-right text-slate-700">
                      <span className="text-emerald-700">
                        {day.confirmedKm.toLocaleString('en-IN')}C
                      </span>{' '}
                      ·{' '}
                      <span className="text-amber-700">
                        {day.estimatedKm.toLocaleString('en-IN')}E
                      </span>{' '}
                      ·{' '}
                      <strong className="text-slate-900">
                        {day.totalKm.toLocaleString('en-IN')} km
                      </strong>{' '}
                      ({day.tripCount})
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Filtered & Paginated Personal Trip History */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <CardTitle>My Trip History</CardTitle>
            <CardDescription>
              Filter your trips by vehicle, start date (IST), and status.
            </CardDescription>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="whitespace-nowrap shrink-0 self-start sm:self-auto"
            disabled={isExportingTrips || isTripsLoading}
            onClick={() => void handleExportTripsCsv()}
          >
            <Download className="w-4 h-4" />
            <span>{isExportingTrips ? 'Exporting...' : 'Export Trips CSV'}</span>
          </Button>
        </CardHeader>

        <CardContent className="border-t border-slate-100 py-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label htmlFor="driver-history-vehicle">Vehicle</Label>
              <select
                id="driver-history-vehicle"
                value={vehicleFilter}
                onChange={(e) => {
                  setVehicleFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
              >
                <option value="">All vehicles</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={String(v.id)}>
                    {v.registrationNumber} · {v.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="driver-history-start">Start Date From (IST)</Label>
              <Input
                id="driver-history-start"
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setPage(1);
                }}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="driver-history-end">Start Date To (IST)</Label>
              <Input
                id="driver-history-end"
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setPage(1);
                }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {STATUS_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setStatusFilter(opt.value);
                    setPage(1);
                  }}
                  className={`min-h-[34px] px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    statusFilter === opt.value
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-600">
              {hasHistoryFilters && (
                <Button variant="ghost" size="sm" onClick={resetHistoryFilters}>
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </Button>
              )}
              <span>
                {startEntry}–{endEntry} of {pagination.totalCount}
              </span>
            </div>
          </div>

          {tripsError && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
            >
              {tripsError}
            </div>
          )}
        </CardContent>

        <CardContent className="p-0 border-t border-slate-100">
          {isTripsLoading ? (
            <div className="p-6 text-sm text-slate-500">Loading your trips...</div>
          ) : trips.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <p className="text-sm text-slate-600">
                {hasHistoryFilters
                  ? 'No trips match the selected filters.'
                  : 'You have not logged any trips yet.'}
              </p>
              {hasHistoryFilters ? (
                <Button variant="outline" size="sm" onClick={resetHistoryFilters}>
                  Clear Filters
                </Button>
              ) : (
                <Button variant="outline" size="sm" onClick={onNavigateVehicles}>
                  View Vehicles
                </Button>
              )}
            </div>
          ) : (
            <>
              <div className="divide-y divide-slate-100">
                {trips.map((t) => {
                  const isOpen = t.status === 'ACTIVE' || t.status === 'AWAITING_READING';
                  const canAckEstimate =
                    t.status === 'COMPLETED' && t.isEstimated && t.driverAckStatus === null;
                  return (
                    <div key={t.id} className="p-4 sm:px-6 space-y-2.5">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-semibold text-slate-900">
                              {t.vehicleRegistration}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="font-medium text-slate-800">{t.vehicleName}</span>
                          </div>
                          <div className="text-xs text-slate-600">{t.purpose}</div>
                        </div>

                        <div className="text-left sm:text-right text-xs">
                          <div
                            className={`font-semibold ${
                              t.status === 'ACTIVE'
                                ? 'text-blue-700'
                                : t.status === 'AWAITING_READING'
                                  ? 'text-amber-700'
                                  : t.status === 'COMPLETED'
                                    ? 'text-emerald-700'
                                    : 'text-slate-500'
                            }`}
                          >
                            {formatStatusText(t.status)}
                            {t.status === 'COMPLETED' &&
                              ` · ${t.isEstimated ? 'Estimated' : 'Confirmed'}`}
                          </div>
                          {t.isOverdueIncomplete && (
                            <div className="text-amber-700 font-medium">
                              Incomplete (&gt;{incompleteTripHours}h)
                            </div>
                          )}
                          {t.needsReview && (
                            <div className="text-amber-700 font-medium">Needs review</div>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-slate-700">
                        <span>
                          {t.startKm.toLocaleString('en-IN')} km →{' '}
                          {t.endKm !== null ? `${t.endKm.toLocaleString('en-IN')} km` : 'Open'}
                        </span>
                        {t.distance !== null && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-slate-900">
                              {t.distance.toLocaleString('en-IN')} km
                            </span>
                          </>
                        )}
                      </div>

                      <div className="text-xs font-mono tabular-nums text-slate-500">
                        Start: {formatKolkataDateTime(t.startTime)}
                        {t.endTime && ` · End: ${formatKolkataDateTime(t.endTime)}`}
                      </div>

                      {t.closureReason && (
                        <div className="text-xs text-slate-600">
                          Note: {t.closureReason}
                          {t.closedByName ? ` · Closed by ${t.closedByName}` : ''}
                        </div>
                      )}

                      <div className="pt-1 flex flex-wrap gap-2">
                        {isOpen && (
                          <>
                            <Button size="sm" onClick={() => onSelectEndTrip(t)}>
                              {t.status === 'AWAITING_READING' ? 'Enter Reading' : 'End Trip'}
                            </Button>
                            {t.status === 'ACTIVE' && (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => onSelectAwaitingTrip(t)}
                              >
                                Don&apos;t Have Reading
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-red-700 hover:bg-red-50"
                              onClick={() => onSelectCancelTrip(t)}
                            >
                              Cancel Trip
                            </Button>
                          </>
                        )}

                        {canAckEstimate && (
                          <>
                            <Button
                              size="sm"
                              disabled={ackBusyTripId === t.id}
                              onClick={() => void onAcknowledgeEstimate(t, 'CONFIRMED')}
                            >
                              Looks right
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={ackBusyTripId === t.id}
                              onClick={() => void onAcknowledgeEstimate(t, 'DONT_REMEMBER')}
                            >
                              I don&apos;t remember
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={ackBusyTripId === t.id}
                              onClick={() => onSelectDisputeTrip(t)}
                            >
                              It was different
                            </Button>
                          </>
                        )}

                        {t.hasPhoto && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => onSelectPhotoTrip(t)}
                          >
                            <Camera className="w-3.5 h-3.5" />
                            <span>View Photo</span>
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="px-4 sm:px-6 py-3 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-slate-50/50">
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <span>Per page:</span>
                  <select
                    aria-label="Trips per page"
                    value={String(pageSize)}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setPage(1);
                    }}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono text-slate-900"
                  >
                    <option value="10">10</option>
                    <option value="20">20</option>
                    <option value="50">50</option>
                  </select>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1 || isTripsLoading}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Prev</span>
                  </Button>
                  <span className="text-xs font-mono tabular-nums text-slate-700 px-2">
                    Page {pagination.page} of {pagination.totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= pagination.totalPages || isTripsLoading}
                    onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                  >
                    <span>Next</span>
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
