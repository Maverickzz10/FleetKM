import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Camera,
  Car,
  CheckCircle2,
  ClipboardList,
  Clock,
  LayoutDashboard,
  LogOut,
  QrCode,
  Route,
  Settings,
  User,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiError, apiRequest, type AdminOverviewData } from '../lib/api';
import { formatKolkataDateTime } from '../lib/dateTime';
import { updateSettingsSchema, type UpdateSettingsInput } from '../shared/schemas/settings';
import { AuditLogsPanel } from './admin/AuditLogsPanel';
import { CorrectionsPanel } from './admin/CorrectionsPanel';
import { DriversPanel } from './admin/DriversPanel';
import { QrLabelsPanel } from './admin/QrLabelsPanel';
import { ReportsPanel } from './admin/ReportsPanel';
import { TripsPanel } from './admin/TripsPanel';
import { VehiclesPanel } from './admin/VehiclesPanel';
import { PWAInstallButton } from './shared/PWAStatusBar';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Input } from './ui/input';
import { Label } from './ui/label';

export type AdminTab =
  | 'overview'
  | 'trips'
  | 'reports'
  | 'corrections'
  | 'vehicles'
  | 'qr-labels'
  | 'drivers'
  | 'audit'
  | 'settings'
  | 'account';

interface AdminLayoutProps {
  activeTab: AdminTab;
  onNavigate: (path: string) => void;
}

function formatOpenDurationHours(startTimeIso: string): string {
  const ms = Date.now() - new Date(startTimeIso).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return '0h';
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
}

export function AdminLayout({ activeTab, onNavigate }: AdminLayoutProps) {
  const { user, token, logout } = useAuth();
  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const settingsForm = useForm<UpdateSettingsInput>({
    resolver: zodResolver(updateSettingsSchema),
    defaultValues: {
      incompleteTripHours: 12,
      confirmDistanceKm: 500,
    },
  });

  const loadOverview = useCallback(async () => {
    if (!token) return;
    setIsLoading(true);
    setLoadError(null);
    try {
      const data = await apiRequest<AdminOverviewData>('/api/admin/overview', { token });
      setOverview(data);
      settingsForm.reset({
        incompleteTripHours: data.settings.incompleteTripHours,
        confirmDistanceKm: data.settings.confirmDistanceKm,
      });
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Unable to load admin overview.');
    } finally {
      setIsLoading(false);
    }
  }, [token, settingsForm]);

  useEffect(() => {
    if (activeTab === 'overview' || activeTab === 'settings') {
      void loadOverview();
    }
  }, [activeTab, loadOverview]);

  const handleSaveSettings = settingsForm.handleSubmit(async (values) => {
    if (!token) return;
    setSaveMessage(null);
    setSaveError(null);
    try {
      const res = await apiRequest<{ settings: AdminOverviewData['settings'] }>(
        '/api/admin/settings',
        {
          method: 'PUT',
          token,
          body: values,
        }
      );
      setOverview((prev) => (prev ? { ...prev, settings: res.settings } : prev));
      setSaveMessage('Fleet thresholds updated and logged.');
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : 'Unable to save settings.');
    }
  });

  const handleSignOut = async () => {
    await logout();
    onNavigate('/login');
  };

  const tabTitles: Record<AdminTab, string> = {
    overview: 'Admin Overview',
    trips: 'Trip History',
    reports: 'Reports',
    corrections: 'Correction Requests',
    vehicles: 'Vehicles',
    'qr-labels': 'Print QR Labels',
    drivers: 'Drivers',
    audit: 'Audit Log',
    settings: 'Fleet Settings',
    account: 'Administrator Account',
  };

  const navItems: Array<{ tab: AdminTab; path: string; label: string; icon: typeof LayoutDashboard }> = [
    { tab: 'overview', path: '/admin', label: 'Overview', icon: LayoutDashboard },
    { tab: 'trips', path: '/admin/trips', label: 'Trips', icon: Route },
    { tab: 'reports', path: '/admin/reports', label: 'Reports', icon: BarChart3 },
    { tab: 'corrections', path: '/admin/corrections', label: 'Corrections', icon: AlertTriangle },
    { tab: 'vehicles', path: '/admin/vehicles', label: 'Vehicles', icon: Car },
    { tab: 'qr-labels', path: '/admin/qr-labels', label: 'QR Labels', icon: QrCode },
    { tab: 'drivers', path: '/admin/drivers', label: 'Drivers', icon: Users },
    { tab: 'audit', path: '/admin/audit-logs', label: 'Audit Log', icon: ClipboardList },
    { tab: 'settings', path: '/admin/settings', label: 'Settings', icon: Settings },
    { tab: 'account', path: '/admin/account', label: 'Account', icon: User },
  ];

  const incompleteTrips = overview?.incompleteTrips ?? [];
  const pendingCorrections = overview?.pendingCorrections ?? [];

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop sidebar */}
      <aside className="hidden md:flex md:w-60 md:flex-col md:fixed md:inset-y-0 bg-white border-r border-slate-200 print:hidden">
        <div className="h-14 px-5 flex items-center border-b border-slate-200">
          <span className="text-lg font-bold tracking-tight text-slate-900">FleetKM</span>
        </div>

        <nav aria-label="Admin sidebar" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.tab}
                type="button"
                onClick={() => onNavigate(item.path)}
                className={`w-full min-h-[44px] flex items-center gap-3 px-3 rounded-lg text-sm font-medium cursor-pointer transition-colors ${
                  activeTab === item.tab
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 space-y-2">
          <Button
            variant="outline"
            size="sm"
            className="w-full justify-start"
            onClick={() => onNavigate('/driver')}
          >
            Switch to Driver View
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start text-red-700 hover:text-red-800 hover:bg-red-50"
            onClick={handleSignOut}
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </Button>
        </div>
      </aside>

      {/* Main area */}
      <div className="flex-1 md:pl-60 print:pl-0 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-13 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 print:hidden">
          <div className="flex items-center gap-2 min-w-0">
            <span className="md:hidden text-base font-bold text-slate-900 shrink-0">FleetKM</span>
            <span className="md:hidden text-slate-300" aria-hidden="true">
              /
            </span>
            <span className="text-sm font-medium text-slate-700 truncate">
              {tabTitles[activeTab]}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact />
            <span className="hidden sm:inline text-xs text-slate-600">
              {user?.name} · ADMIN
            </span>
            <button
              type="button"
              aria-label="Reports"
              onClick={() => onNavigate('/admin/reports')}
              className="md:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <BarChart3 className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Print QR Labels"
              onClick={() => onNavigate('/admin/qr-labels')}
              className="md:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <QrCode className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Correction Requests"
              onClick={() => onNavigate('/admin/corrections')}
              className="md:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <AlertTriangle className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Settings"
              onClick={() => onNavigate('/admin/settings')}
              className="md:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Account"
              onClick={() => onNavigate('/admin/account')}
              className="md:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <User className="w-4 h-4" />
            </button>
            <Button variant="ghost" size="sm" onClick={handleSignOut} className="md:hidden">
              <LogOut className="w-4 h-4" />
              <span>Out</span>
            </Button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-6 pb-24 md:pb-8 print:p-0 print:max-w-none">
          {activeTab === 'trips' && token ? (
            <TripsPanel token={token} />
          ) : activeTab === 'reports' && token ? (
            <ReportsPanel token={token} />
          ) : activeTab === 'corrections' && token ? (
            <CorrectionsPanel token={token} />
          ) : activeTab === 'vehicles' && token ? (
            <VehiclesPanel
              token={token}
              onOpenQrLabels={() => onNavigate('/admin/qr-labels')}
            />
          ) : activeTab === 'qr-labels' && token ? (
            <QrLabelsPanel token={token} />
          ) : activeTab === 'drivers' && token ? (
            <DriversPanel token={token} />
          ) : activeTab === 'audit' && token ? (
            <AuditLogsPanel token={token} />
          ) : activeTab === 'settings' ? (
            <div className="max-w-xl space-y-6">
              <div>
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Fleet Settings</h1>
                <p className="mt-1 text-sm text-slate-600">
                  Configure operational thresholds used across trip validation and reminders.
                </p>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle>Trip Thresholds</CardTitle>
                  <CardDescription>
                    Saved in PostgreSQL, audited automatically, and displayed in Asia/Kolkata time.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {saveMessage && (
                    <div
                      role="status"
                      className="mb-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800"
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
                      <span>{saveMessage}</span>
                    </div>
                  )}
                  {saveError && (
                    <div
                      role="alert"
                      className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
                    >
                      {saveError}
                    </div>
                  )}

                  <form onSubmit={handleSaveSettings} className="space-y-4" noValidate>
                    <div className="space-y-1.5">
                      <Label htmlFor="incompleteTripHours">
                        Incomplete Trip Threshold (hours)
                      </Label>
                      <Input
                        id="incompleteTripHours"
                        type="number"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        {...settingsForm.register('incompleteTripHours', { valueAsNumber: true })}
                      />
                      <p className="text-xs text-slate-500">
                        Active or Awaiting Reading trips older than this duration are highlighted as incomplete.
                      </p>
                      {settingsForm.formState.errors.incompleteTripHours && (
                        <p className="text-xs text-red-600">
                          {settingsForm.formState.errors.incompleteTripHours.message}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="confirmDistanceKm">
                        Distance Confirmation Threshold (km)
                      </Label>
                      <Input
                        id="confirmDistanceKm"
                        type="number"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        {...settingsForm.register('confirmDistanceKm', { valueAsNumber: true })}
                      />
                      <p className="text-xs text-slate-500">
                        Trips or unlogged gaps above this distance require confirmation and review.
                      </p>
                      {settingsForm.formState.errors.confirmDistanceKm && (
                        <p className="text-xs text-red-600">
                          {settingsForm.formState.errors.confirmDistanceKm.message}
                        </p>
                      )}
                    </div>

                    <Button
                      type="submit"
                      size="lg"
                      disabled={settingsForm.formState.isSubmitting || isLoading}
                    >
                      {settingsForm.formState.isSubmitting ? 'Saving...' : 'Save Settings'}
                    </Button>
                  </form>
                </CardContent>
              </Card>
            </div>
          ) : activeTab === 'account' ? (
            <div className="max-w-xl space-y-6">
              <div>
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
                  Administrator Account
                </h1>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span>{user?.name}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{user?.username}</span>
                  <span aria-hidden="true">·</span>
                  <span>ADMIN</span>
                </div>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle>Session &amp; App Access</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                    <div>
                      <dt className="text-slate-500">Name</dt>
                      <dd className="mt-1 font-medium text-slate-900">{user?.name}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Username / Phone</dt>
                      <dd className="mt-1 font-mono text-slate-900">{user?.username}</dd>
                    </div>
                  </dl>
                  <div className="pt-4 border-t border-slate-100 flex flex-wrap gap-3">
                    <PWAInstallButton />
                    <Button variant="outline" onClick={() => onNavigate('/driver')}>
                      Switch to Driver View
                    </Button>
                    <Button variant="danger" onClick={handleSignOut}>
                      <LogOut className="w-4 h-4" />
                      <span>Sign Out</span>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </div>
          ) : (
            <div className="space-y-6">
              <div>
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
                  Fleet Operations Overview
                </h1>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span>Signed in as {user?.name}</span>
                  <span aria-hidden="true">·</span>
                  <span>Timezone: {overview?.settings.timezone ?? 'Asia/Kolkata'}</span>
                </div>
              </div>

              {loadError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
                >
                  {loadError}
                </div>
              )}

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <Card>
                  <CardContent className="py-4">
                    <p className="text-xs font-medium text-slate-500">Active Vehicles</p>
                    <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                      {isLoading
                        ? '—'
                        : `${overview?.stats.activeVehicles ?? 0} / ${overview?.stats.totalVehicles ?? 0}`}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="py-4">
                    <p className="text-xs font-medium text-slate-500">Drivers</p>
                    <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                      {isLoading ? '—' : overview?.stats.driverCount ?? 0}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="py-4">
                    <p className="text-xs font-medium text-slate-500">
                      Incomplete Open (&gt;{overview?.settings.incompleteTripHours ?? 12}h)
                    </p>
                    <p
                      className={`mt-1 text-2xl font-bold font-mono tabular-nums ${
                        (overview?.stats.incompleteTripsCount ?? 0) > 0
                          ? 'text-amber-700'
                          : 'text-slate-900'
                      }`}
                    >
                      {isLoading ? '—' : overview?.stats.incompleteTripsCount ?? 0}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="py-4">
                    <p className="text-xs font-medium text-slate-500">Pending Corrections</p>
                    <p
                      className={`mt-1 text-2xl font-bold font-mono tabular-nums ${
                        (overview?.stats.pendingCorrectionsCount ?? 0) > 0
                          ? 'text-amber-700'
                          : 'text-slate-900'
                      }`}
                    >
                      {isLoading ? '—' : overview?.stats.pendingCorrectionsCount ?? 0}
                    </p>
                  </CardContent>
                </Card>
              </div>

              {/* Actionable Admin Queues: Incomplete Trips & Pending Correction Requests */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card className={incompleteTrips.length > 0 ? 'border-amber-300' : ''}>
                  <CardHeader className="flex flex-row items-start justify-between gap-3">
                    <div>
                      <CardTitle className="flex items-center gap-2 text-base">
                        <Clock className="w-4 h-4 text-amber-700 shrink-0" />
                        <span>
                          Incomplete Trips (&gt;{overview?.settings.incompleteTripHours ?? 12}h)
                        </span>
                      </CardTitle>
                      <CardDescription>
                        Open trips exceeding the configured time threshold.
                      </CardDescription>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onNavigate('/admin/trips')}
                    >
                      <span>View Trips</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Button>
                  </CardHeader>
                  <CardContent className="p-0">
                    {isLoading ? (
                      <div className="px-6 py-4 text-sm text-slate-500">Checking open trips...</div>
                    ) : incompleteTrips.length === 0 ? (
                      <div className="px-6 py-5 text-sm text-slate-600 border-t border-slate-100">
                        No open trips exceed the {overview?.settings.incompleteTripHours ?? 12}h
                        limit.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 border-t border-slate-100">
                        {incompleteTrips.map((t) => (
                          <div
                            key={t.id}
                            className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2 text-sm">
                                <span className="font-mono font-semibold text-slate-900">
                                  {t.vehicleRegistration}
                                </span>
                                <span aria-hidden="true" className="text-slate-300">
                                  ·
                                </span>
                                <span className="font-medium text-slate-800">{t.driverName}</span>
                              </div>
                              <div className="text-xs font-mono tabular-nums text-slate-600">
                                Start {t.startKm.toLocaleString('en-IN')} km ·{' '}
                                {formatKolkataDateTime(t.startTime)} ·{' '}
                                <span className="font-semibold text-amber-800">
                                  {formatOpenDurationHours(t.startTime)} open
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-xs font-medium text-amber-800">
                                {t.status === 'AWAITING_READING' ? 'Awaiting Reading' : 'Active'}
                              </span>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => onNavigate('/admin/trips')}
                              >
                                Close / View
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>

                <Card className={pendingCorrections.length > 0 ? 'border-amber-300' : ''}>
                  <CardHeader className="flex flex-row items-start justify-between gap-3">
                    <div>
                      <CardTitle className="flex items-center gap-2 text-base">
                        <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                        <span>Pending Correction Requests</span>
                      </CardTitle>
                      <CardDescription>
                        Driver disputes on Estimated trip closures waiting for review.
                      </CardDescription>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onNavigate('/admin/corrections')}
                    >
                      <span>Review All</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Button>
                  </CardHeader>
                  <CardContent className="p-0">
                    {isLoading ? (
                      <div className="px-6 py-4 text-sm text-slate-500">
                        Checking correction requests...
                      </div>
                    ) : pendingCorrections.length === 0 ? (
                      <div className="px-6 py-5 text-sm text-slate-600 border-t border-slate-100">
                        No pending correction requests to review.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 border-t border-slate-100">
                        {pendingCorrections.map((req) => (
                          <div
                            key={req.id}
                            className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2 text-sm">
                                <span className="font-mono font-semibold text-slate-900">
                                  {req.vehicleRegistration}
                                </span>
                                <span aria-hidden="true" className="text-slate-300">
                                  ·
                                </span>
                                <span className="font-medium text-slate-800">
                                  {req.requestedByName}
                                </span>
                              </div>
                              <div className="text-xs font-mono tabular-nums text-slate-700">
                                Closed {req.tripEndKm?.toLocaleString('en-IN') ?? '—'} km →
                                Requested {req.requestedEndKm?.toLocaleString('en-IN') ?? '—'} km
                              </div>
                              {req.reason && (
                                <div className="text-xs text-slate-600 truncate">
                                  {req.reason}
                                </div>
                              )}
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {req.photoPath && (
                                <Camera
                                  className="w-4 h-4 text-slate-500"
                                  aria-label="Includes odometer photo"
                                />
                              )}
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => onNavigate('/admin/corrections')}
                              >
                                Review
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card>
                  <CardHeader>
                    <CardTitle>Fleet Quick Actions</CardTitle>
                    <CardDescription>
                      Manage trips, correction requests, vehicles, QR labels, drivers, and audit
                      records.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-wrap gap-3">
                    <Button size="sm" onClick={() => onNavigate('/admin/trips')}>
                      View Trips
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onNavigate('/admin/reports')}
                    >
                      <BarChart3 className="w-4 h-4" />
                      <span>Reports</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onNavigate('/admin/corrections')}
                    >
                      Review Corrections
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => onNavigate('/admin/vehicles')}>
                      Manage Vehicles
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onNavigate('/admin/qr-labels')}
                    >
                      <QrCode className="w-4 h-4" />
                      <span>Print QR Labels</span>
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => onNavigate('/admin/drivers')}>
                      Manage Drivers
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onNavigate('/admin/audit-logs')}
                    >
                      View Audit Log
                    </Button>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle>Access &amp; Integrity Rules</CardTitle>
                    <CardDescription>
                      Server-enforced safeguards active on every action.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2.5 text-sm text-slate-700">
                    <div className="flex items-center justify-between py-1 border-b border-slate-100">
                      <span>Transactional audit logging</span>
                      <span className="font-medium text-emerald-700">Active</span>
                    </div>
                    <div className="flex items-center justify-between py-1 border-b border-slate-100">
                      <span>Deactivate ends driver sessions</span>
                      <span className="font-medium text-emerald-700">Enforced</span>
                    </div>
                    <div className="flex items-center justify-between py-1">
                      <span>Public sign-up &amp; driver admin access</span>
                      <span className="font-medium text-emerald-700">Blocked (403)</span>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Mobile thumb-zone bottom navigation (<= 56px height) */}
      <nav
        aria-label="Admin mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-14 bg-white border-t border-slate-200 grid grid-cols-5 print:hidden"
      >
        {[
          { tab: 'overview' as const, path: '/admin', label: 'Home', icon: LayoutDashboard },
          { tab: 'trips' as const, path: '/admin/trips', label: 'Trips', icon: Route },
          { tab: 'vehicles' as const, path: '/admin/vehicles', label: 'Vehicles', icon: Car },
          { tab: 'qr-labels' as const, path: '/admin/qr-labels', label: 'QR Labels', icon: QrCode },
          { tab: 'drivers' as const, path: '/admin/drivers', label: 'Drivers', icon: Users },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.tab}
              type="button"
              onClick={() => onNavigate(item.path)}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer ${
                activeTab === item.tab ? 'text-slate-900' : 'text-slate-500'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
