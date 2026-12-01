import { useCallback, useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import {
  ApiError,
  apiRequest,
  downloadAuthorizedCsv,
  type ClientUser,
  type ReportPeriod,
  type TripReportData,
  type VehicleItem,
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

interface ReportsPanelProps {
  token: string;
}

type ReportBreakdownTab = 'vehicle' | 'driver' | 'date' | 'gaps';

const PERIOD_OPTIONS: Array<{ value: ReportPeriod; label: string }> = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'custom', label: 'Custom Range' },
];

export function ReportsPanel({ token }: ReportsPanelProps) {
  const todayIst = getTodayKolkataDateString();
  const currentMonthIst = getKolkataMonthString();

  const [period, setPeriod] = useState<ReportPeriod>('monthly');
  const [anchorDate, setAnchorDate] = useState<string>(todayIst);
  const [month, setMonth] = useState<string>(currentMonthIst);
  const [customStart, setCustomStart] = useState<string>(todayIst);
  const [customEnd, setCustomEnd] = useState<string>(todayIst);
  const [vehicleId, setVehicleId] = useState<string>('');
  const [driverId, setDriverId] = useState<string>('');
  const [activeView, setActiveView] = useState<ReportBreakdownTab>('vehicle');

  const [vehiclesList, setVehiclesList] = useState<VehicleItem[]>([]);
  const [driversList, setDriversList] = useState<ClientUser[]>([]);
  const [report, setReport] = useState<TripReportData | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [vRes, dRes] = await Promise.all([
          apiRequest<{ vehicles: VehicleItem[] }>('/api/admin/vehicles?status=all', { token }),
          apiRequest<{ drivers: ClientUser[] }>('/api/admin/drivers?status=all', { token }),
        ]);
        if (!active) return;
        setVehiclesList(vRes.vehicles);
        setDriversList(dRes.drivers);
      } catch {
        // Ignore non-critical metadata load error
      }
    })();
    return () => {
      active = false;
    };
  }, [token]);

  const buildQueryParams = useCallback(
    (section?: 'all' | 'vehicle' | 'driver' | 'date') => {
      const params = new URLSearchParams();
      params.set('period', period);
      if (period === 'daily' || period === 'weekly') {
        params.set('date', anchorDate);
      } else if (period === 'monthly') {
        params.set('month', month);
      } else {
        params.set('startDate', customStart);
        params.set('endDate', customEnd);
      }
      if (vehicleId) params.set('vehicleId', vehicleId);
      if (driverId) params.set('driverId', driverId);
      if (section) params.set('section', section);
      return params;
    },
    [period, anchorDate, month, customStart, customEnd, vehicleId, driverId]
  );

  const loadReport = useCallback(async () => {
    if (period === 'custom' && (!customStart || !customEnd || customStart > customEnd)) {
      setError('Select valid start and end dates with start date before or equal to end date.');
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const params = buildQueryParams();
      const res = await apiRequest<{ report: TripReportData }>(
        `/api/admin/reports?${params.toString()}`,
        { token }
      );
      setReport(res.report);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to generate report.');
    } finally {
      setIsLoading(false);
    }
  }, [token, period, customStart, customEnd, buildQueryParams]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const handleExportCsv = async (section: 'all' | 'vehicle' | 'driver' | 'date' = 'all') => {
    if (isExporting) return;
    if (period === 'custom' && (!customStart || !customEnd || customStart > customEnd)) {
      setError('Select valid start and end dates before exporting.');
      return;
    }
    setIsExporting(true);
    setError(null);
    try {
      const params = buildQueryParams(section);
      await downloadAuthorizedCsv(
        token,
        `/api/admin/reports/export?${params.toString()}`,
        `fleet-report-${period}-${report?.range.startDate ?? todayIst}.csv`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to export report CSV.');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Distance &amp; Trip Reports</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span>Grouped by trip start date (Asia/Kolkata)</span>
            <span aria-hidden="true">·</span>
            <span>Cancelled trips excluded</span>
            {report && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {report.range.label} ({report.summary.cancelledTripsExcluded} cancelled excluded)
                </span>
              </>
            )}
          </div>
        </div>

        <Button
          variant="outline"
          size="sm"
          className="whitespace-nowrap shrink-0 self-start sm:self-auto"
          disabled={isExporting || isLoading}
          onClick={() => void handleExportCsv('all')}
        >
          <Download className="w-4 h-4" />
          <span>{isExporting ? 'Exporting...' : 'Export Report CSV'}</span>
        </Button>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="py-4 space-y-4">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setPeriod(opt.value)}
                className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  period === opt.value
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {(period === 'daily' || period === 'weekly') && (
              <div className="space-y-1.5">
                <Label htmlFor="report-anchor-date">
                  {period === 'daily' ? 'Date (IST)' : 'Week Containing Date (IST)'}
                </Label>
                <Input
                  id="report-anchor-date"
                  type="date"
                  value={anchorDate}
                  onChange={(e) => setAnchorDate(e.target.value)}
                />
              </div>
            )}

            {period === 'monthly' && (
              <div className="space-y-1.5">
                <Label htmlFor="report-month">Month (IST)</Label>
                <Input
                  id="report-month"
                  type="month"
                  value={month}
                  onChange={(e) => setMonth(e.target.value)}
                />
              </div>
            )}

            {period === 'custom' && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="report-custom-start">Start Date (IST)</Label>
                  <Input
                    id="report-custom-start"
                    type="date"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="report-custom-end">End Date (IST)</Label>
                  <Input
                    id="report-custom-end"
                    type="date"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                  />
                </div>
              </>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="report-vehicle-filter">Vehicle</Label>
              <select
                id="report-vehicle-filter"
                value={vehicleId}
                onChange={(e) => setVehicleId(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
              >
                <option value="">All vehicles</option>
                {vehiclesList.map((v) => (
                  <option key={v.id} value={String(v.id)}>
                    {v.registrationNumber} · {v.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="report-driver-filter">Driver</Label>
              <select
                id="report-driver-filter"
                value={driverId}
                onChange={(e) => setDriverId(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
              >
                <option value="">All drivers</option>
                {driversList.map((d) => (
                  <option key={d.id} value={String(d.id)}>
                    {d.name} ({d.username})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </CardContent>
      </Card>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {error}
        </div>
      )}

      {/* KPI Summary Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="py-4">
            <p className="text-xs font-medium text-slate-500">Confirmed Distance</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-700">
              {isLoading ? '—' : `${(report?.summary.confirmedKm ?? 0).toLocaleString('en-IN')} km`}
            </p>
            <p className="mt-1 text-xs font-mono tabular-nums text-slate-500">
              {isLoading ? '—' : `${report?.summary.confirmedTrips ?? 0} confirmed trips`}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="py-4">
            <p className="text-xs font-medium text-slate-500">Estimated Distance</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-700">
              {isLoading ? '—' : `${(report?.summary.estimatedKm ?? 0).toLocaleString('en-IN')} km`}
            </p>
            <p className="mt-1 text-xs font-mono tabular-nums text-slate-500">
              {isLoading ? '—' : `${report?.summary.estimatedTrips ?? 0} estimated trips`}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="py-4">
            <p className="text-xs font-medium text-slate-500">Total Driven Distance</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
              {isLoading ? '—' : `${(report?.summary.totalKm ?? 0).toLocaleString('en-IN')} km`}
            </p>
            <p className="mt-1 text-xs font-mono tabular-nums text-slate-500">
              {isLoading
                ? '—'
                : `${report?.summary.tripCount ?? 0} valid trips (${report?.summary.openTrips ?? 0} open)`}
            </p>
          </CardContent>
        </Card>

        <Card className={(report?.summary.unassignedKm ?? 0) > 0 ? 'border-amber-300' : ''}>
          <CardContent className="py-4">
            <p className="text-xs font-medium text-slate-500">Unlogged / Unassigned</p>
            <p
              className={`mt-1 text-2xl font-bold font-mono tabular-nums ${
                (report?.summary.unassignedKm ?? 0) > 0 ? 'text-amber-700' : 'text-slate-900'
              }`}
            >
              {isLoading
                ? '—'
                : `${(report?.summary.unassignedKm ?? 0).toLocaleString('en-IN')} km`}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {driverId
                ? 'Hidden when filtered by driver'
                : 'Credited to no driver'}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(
            [
              { key: 'vehicle', label: `Vehicle-wise (${report?.byVehicle.length ?? 0})` },
              { key: 'driver', label: `Driver-wise (${report?.byDriver.length ?? 0})` },
              { key: 'date', label: `Date-wise (${report?.byDate.length ?? 0})` },
              { key: 'gaps', label: `Unassigned Gaps (${report?.unassignedEvents.length ?? 0})` },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setActiveView(item.key)}
              className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activeView === item.key
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {activeView !== 'gaps' && (
          <Button
            variant="ghost"
            size="sm"
            disabled={isExporting || isLoading}
            onClick={() => void handleExportCsv(activeView)}
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Current View CSV</span>
          </Button>
        )}
      </div>

      {/* Report Tables */}
      <Card>
        <CardHeader>
          <CardTitle>
            {activeView === 'vehicle'
              ? 'Vehicle-wise Distance Breakdown'
              : activeView === 'driver'
                ? 'Driver-wise Distance Breakdown'
                : activeView === 'date'
                  ? 'Date-wise Breakdown (Trip Start Date · Asia/Kolkata)'
                  : 'Unlogged & Unassigned Distance Gaps'}
          </CardTitle>
          <CardDescription>
            {activeView === 'driver'
              ? 'Unlogged or unassigned gaps are never credited to any driver. Confirmed and Estimated KM are tracked separately.'
              : activeView === 'gaps'
                ? 'Calculated dynamically as next start KM minus previous valid reading. Not attributed to any driver.'
                : 'Confirmed and Estimated distances shown separately. Cancelled trips are excluded from all counts and totals.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-6 text-sm text-slate-500">Generating report...</div>
          ) : activeView === 'vehicle' ? (
            (report?.byVehicle ?? []).length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-600">
                No non-cancelled vehicle trips found in this period.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                      <th className="py-3 px-4">Vehicle</th>
                      <th className="py-3 px-4 text-right">Trips</th>
                      <th className="py-3 px-4 text-right">Confirmed KM</th>
                      <th className="py-3 px-4 text-right">Estimated KM</th>
                      <th className="py-3 px-4 text-right">Total Driven KM</th>
                      <th className="py-3 px-4 text-right">Unassigned KM</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report?.byVehicle.map((v) => (
                      <tr key={v.vehicleId} className="hover:bg-slate-50/60">
                        <td className="py-3 px-4">
                          <div className="font-mono font-semibold text-slate-900">
                            {v.vehicleRegistration}
                          </div>
                          <div className="text-xs text-slate-600">{v.vehicleName}</div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-800">
                          <div>{v.tripCount}</div>
                          <div className="text-[11px] text-slate-500">
                            {v.confirmedTrips}C · {v.estimatedTrips}E
                            {v.openTrips > 0 ? ` · ${v.openTrips} Open` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                          {v.confirmedKm.toLocaleString('en-IN')} km
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 font-medium">
                          {v.estimatedKm.toLocaleString('en-IN')} km
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {v.totalKm.toLocaleString('en-IN')} km
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-800">
                          {v.unassignedKm > 0 ? `${v.unassignedKm.toLocaleString('en-IN')} km` : '0 km'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : activeView === 'driver' ? (
            (report?.byDriver ?? []).length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-600">
                No non-cancelled driver trips found in this period.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                      <th className="py-3 px-4">Driver</th>
                      <th className="py-3 px-4 text-right">Trips</th>
                      <th className="py-3 px-4 text-right">Confirmed KM</th>
                      <th className="py-3 px-4 text-right">Estimated KM</th>
                      <th className="py-3 px-4 text-right">Total Driven KM</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report?.byDriver.map((d) => (
                      <tr key={d.driverId} className="hover:bg-slate-50/60">
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{d.driverName}</div>
                          <div className="font-mono text-xs text-slate-500">{d.driverUsername}</div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-800">
                          <div>{d.tripCount}</div>
                          <div className="text-[11px] text-slate-500">
                            {d.confirmedTrips}C · {d.estimatedTrips}E
                            {d.openTrips > 0 ? ` · ${d.openTrips} Open` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                          {d.confirmedKm.toLocaleString('en-IN')} km
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 font-medium">
                          {d.estimatedKm.toLocaleString('en-IN')} km
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {d.totalKm.toLocaleString('en-IN')} km
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : activeView === 'date' ? (
            (report?.byDate ?? []).length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-600">
                No non-cancelled trips started in this date range.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                      <th className="py-3 px-4">Trip Start Date (IST)</th>
                      <th className="py-3 px-4 text-right">Trips</th>
                      <th className="py-3 px-4 text-right">Confirmed KM</th>
                      <th className="py-3 px-4 text-right">Estimated KM</th>
                      <th className="py-3 px-4 text-right">Total Driven KM</th>
                      <th className="py-3 px-4 text-right">Unassigned KM</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report?.byDate.map((day) => (
                      <tr key={day.date} className="hover:bg-slate-50/60">
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{day.label}</div>
                          <div className="font-mono text-xs text-slate-500">{day.date}</div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-800">
                          <div>{day.tripCount}</div>
                          <div className="text-[11px] text-slate-500">
                            {day.confirmedTrips}C · {day.estimatedTrips}E
                            {day.openTrips > 0 ? ` · ${day.openTrips} Open` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                          {day.confirmedKm.toLocaleString('en-IN')} km
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 font-medium">
                          {day.estimatedKm.toLocaleString('en-IN')} km
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {day.totalKm.toLocaleString('en-IN')} km
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-800">
                          {day.unassignedKm > 0
                            ? `${day.unassignedKm.toLocaleString('en-IN')} km`
                            : '0 km'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : (report?.unassignedEvents ?? []).length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-600">
              No unlogged or unassigned distance gaps recorded in this range.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                    <th className="py-3 px-4">Vehicle</th>
                    <th className="py-3 px-4">Detected At (IST)</th>
                    <th className="py-3 px-4">Odometer Gap</th>
                    <th className="py-3 px-4 text-right">Unassigned KM</th>
                    <th className="py-3 px-4">Driver Credit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report?.unassignedEvents.map((ev) => (
                    <tr key={`${ev.tripId}-${ev.toKm}`} className="hover:bg-slate-50/60">
                      <td className="py-3 px-4">
                        <div className="font-mono font-semibold text-slate-900">
                          {ev.vehicleRegistration}
                        </div>
                        <div className="text-xs text-slate-600">{ev.vehicleName}</div>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-700">
                        {formatKolkataDateTime(ev.startTime)}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-800">
                        {ev.fromKm.toLocaleString('en-IN')} → {ev.toKm.toLocaleString('en-IN')} km
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-amber-700">
                        +{ev.gapKm.toLocaleString('en-IN')} km
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500">None (Unassigned)</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
