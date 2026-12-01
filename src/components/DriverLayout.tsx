import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  Ban,
  Bell,
  Camera,
  CheckCircle2,
  Clock,
  Home,
  ListChecks,
  LogOut,
  Play,
  QrCode,
  Search,
  ShieldAlert,
  User,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  ApiError,
  apiRequest,
  type DriverHomeData,
  type DriverVehicleItem,
  type TripItem,
  type TripStatus,
  type VehicleTripContextData,
} from '../lib/api';
import { formatKolkataDateTime } from '../lib/dateTime';
import { DriverTripsAndReports } from './driver/DriverTripsAndReports';
import {
  AwaitingReadingModal,
  CancelTripModal,
  DisputeEstimatedTripModal,
  EndTripModal,
  StartTripModal,
  TakeoverTripModal,
} from './driver/TripModals';
import { PhotoPreviewModal } from './shared/PhotoPreviewModal';
import { PWAInstallButton } from './shared/PWAStatusBar';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Input } from './ui/input';

export type DriverTab = 'home' | 'trips' | 'account';

interface DriverLayoutProps {
  activeTab: DriverTab;
  deepLinkVehicleId?: number | null;
  deepLinkQrCode?: string | null;
  deniedAdminAccess: boolean;
  onNavigate: (path: string) => void;
}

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

function formatElapsedTime(startTimeIso: string): string {
  const ms = Date.now() - new Date(startTimeIso).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return '0m';
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
}

export function DriverLayout({
  activeTab,
  deepLinkVehicleId = null,
  deepLinkQrCode = null,
  deniedAdminAccess,
  onNavigate,
}: DriverLayoutProps) {
  const { user, token, logout } = useAuth();
  const hasDeepLink = Boolean(deepLinkVehicleId || deepLinkQrCode);
  const [homeData, setHomeData] = useState<DriverHomeData | null>(null);
  const [deepLinkData, setDeepLinkData] = useState<VehicleTripContextData | null>(null);
  const [vehicleSearch, setVehicleSearch] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [ackBusyTripId, setAckBusyTripId] = useState<number | null>(null);
  const [refreshSignal, setRefreshSignal] = useState<number>(0);

  const [startTarget, setStartTarget] = useState<DriverVehicleItem | null>(null);
  const [takeoverTarget, setTakeoverTarget] = useState<{
    vehicle: DriverVehicleItem;
    mode: 'takeover' | 'close_awaiting';
  } | null>(null);
  const [endTarget, setEndTarget] = useState<TripItem | null>(null);
  const [awaitingTarget, setAwaitingTarget] = useState<TripItem | null>(null);
  const [cancelTarget, setCancelTarget] = useState<TripItem | null>(null);
  const [disputeTarget, setDisputeTarget] = useState<TripItem | null>(null);
  const [photoPreviewTrip, setPhotoPreviewTrip] = useState<TripItem | null>(null);

  const loadWorkspace = useCallback(async () => {
    if (!token) return;
    setIsLoading(true);
    setLoadError(null);
    try {
      if (deepLinkQrCode) {
        const [ctx, home] = await Promise.all([
          apiRequest<VehicleTripContextData>(
            `/api/vehicles/code/${encodeURIComponent(deepLinkQrCode)}/trip-context`,
            { token }
          ),
          apiRequest<DriverHomeData>('/api/driver/home', { token }),
        ]);
        setDeepLinkData(ctx);
        setHomeData(home);
      } else if (deepLinkVehicleId) {
        const [ctx, home] = await Promise.all([
          apiRequest<VehicleTripContextData>(`/api/vehicles/${deepLinkVehicleId}/trip-context`, {
            token,
          }),
          apiRequest<DriverHomeData>('/api/driver/home', { token }),
        ]);
        setDeepLinkData(ctx);
        setHomeData(home);
      } else {
        const res = await apiRequest<DriverHomeData>('/api/driver/home', { token });
        setDeepLinkData(null);
        setHomeData(res);
      }
      setRefreshSignal((s) => s + 1);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Unable to load driver details.');
    } finally {
      setIsLoading(false);
    }
  }, [token, deepLinkVehicleId, deepLinkQrCode]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const handleSignOut = async () => {
    await logout();
    onNavigate('/login');
  };

  const handleAcknowledgeEstimate = async (
    trip: TripItem,
    choice: 'CONFIRMED' | 'DONT_REMEMBER'
  ) => {
    if (!token || ackBusyTripId !== null) return;
    setAckBusyTripId(trip.id);
    setLoadError(null);
    try {
      await apiRequest(`/api/trips/${trip.id}/acknowledge`, {
        method: 'POST',
        token,
        body: { choice },
      });
      setStatusNotice(
        choice === 'CONFIRMED'
          ? `Confirmed ${trip.vehicleRegistration} reading (${trip.endKm?.toLocaleString('en-IN')} km).`
          : `Kept ${trip.vehicleRegistration} trip marked as Estimated.`
      );
      await loadWorkspace();
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Unable to update trip status.');
    } finally {
      setAckBusyTripId(null);
    }
  };

  const filteredVehicles = (homeData?.vehicles ?? []).filter((v) => {
    const q = vehicleSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      v.registrationNumber.toLowerCase().includes(q) ||
      v.name.toLowerCase().includes(q) ||
      v.brand.toLowerCase().includes(q) ||
      v.model.toLowerCase().includes(q)
    );
  });

  const findOwnedOpenTripForVehicle = (vehicleId: number): TripItem | null => {
    if (homeData?.activeTrip?.vehicleId === vehicleId) return homeData.activeTrip;
    return homeData?.awaitingReadingTrips.find((t) => t.vehicleId === vehicleId) ?? null;
  };

  const renderRemindersCard = () => {
    const overdueOpenMap = new Map<number, TripItem>();
    if (homeData?.activeTrip?.isOverdueIncomplete) {
      overdueOpenMap.set(homeData.activeTrip.id, homeData.activeTrip);
    }
    for (const trip of homeData?.awaitingReadingTrips ?? []) {
      if (trip.isOverdueIncomplete) {
        overdueOpenMap.set(trip.id, trip);
      }
    }
    const overdueOpenTrips = [...overdueOpenMap.values()];
    const pendingAck = homeData?.estimatedTripsNeedingAck ?? [];
    const totalCount = overdueOpenTrips.length + pendingAck.length;

    if (totalCount === 0) return null;

    return (
      <Card className="border-amber-300 bg-amber-50/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-amber-950">
            <Bell className="w-4 h-4 shrink-0 text-amber-700" />
            <span>
              In-App Reminders ({totalCount})
            </span>
          </CardTitle>
          <CardDescription className="text-amber-900">
            Trips open beyond {homeData?.settings.incompleteTripHours ?? 12}h and trips closed on
            your behalf need your attention.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {overdueOpenTrips.map((trip) => (
            <div
              key={`overdue-${trip.id}`}
              className="rounded-lg border border-amber-300 bg-white p-3.5 space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-amber-800">
                    Open Over {homeData?.settings.incompleteTripHours ?? 12}h ·{' '}
                    {formatElapsedTime(trip.startTime)} open
                  </div>
                  <div className="font-mono font-semibold text-slate-900">
                    {trip.vehicleRegistration} · {trip.vehicleName}
                  </div>
                  <div className="text-xs text-slate-600">
                    Started {formatKolkataDateTime(trip.startTime)} · {trip.purpose}
                  </div>
                </div>
                <div className="font-mono tabular-nums text-xs sm:text-right text-slate-800">
                  <div>Start {trip.startKm.toLocaleString('en-IN')} km</div>
                  <div className="font-semibold text-amber-800">{formatStatusText(trip.status)}</div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => setEndTarget(trip)}>
                  {trip.status === 'AWAITING_READING' ? 'Enter Ending Reading' : 'End Trip Now'}
                </Button>
                {trip.status === 'ACTIVE' && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setAwaitingTarget(trip)}
                  >
                    I Don&apos;t Have Reading
                  </Button>
                )}
              </div>
            </div>
          ))}

          {pendingAck.map((trip) => {
            const closedByOther =
              trip.closedByUserId !== null && trip.closedByUserId !== user?.id;
            return (
              <div
                key={`ack-${trip.id}`}
                className="rounded-lg border border-amber-200 bg-white p-3.5 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wide text-amber-800">
                      {closedByOther
                        ? `Closed by ${trip.closedByName ?? 'Admin / Next Driver'}`
                        : 'Estimated Closure · Needs Confirmation'}
                    </div>
                    <div className="font-mono font-semibold text-slate-900">
                      {trip.vehicleRegistration} · {trip.vehicleName}
                    </div>
                    <div className="text-xs text-slate-600">
                      {formatKolkataDateTime(trip.endTime)} ·{' '}
                      {trip.closureReason ?? 'Confirm if the reading matches your trip.'}
                    </div>
                  </div>
                  <div className="font-mono tabular-nums text-xs sm:text-right text-slate-800">
                    <div>
                      {trip.startKm.toLocaleString('en-IN')} →{' '}
                      {trip.endKm?.toLocaleString('en-IN') ?? '—'} km
                    </div>
                    <div className="font-semibold text-slate-900">
                      {trip.distance?.toLocaleString('en-IN') ?? '—'} km (Estimated)
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={ackBusyTripId === trip.id}
                    onClick={() => void handleAcknowledgeEstimate(trip, 'CONFIRMED')}
                  >
                    Looks right
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={ackBusyTripId === trip.id}
                    onClick={() => void handleAcknowledgeEstimate(trip, 'DONT_REMEMBER')}
                  >
                    I don&apos;t remember
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={ackBusyTripId === trip.id}
                    onClick={() => setDisputeTarget(trip)}
                  >
                    It was different
                  </Button>
                  {trip.hasPhoto && (
                    <Button variant="ghost" size="sm" onClick={() => setPhotoPreviewTrip(trip)}>
                      <Camera className="w-3.5 h-3.5" />
                      <span>Photo</span>
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
    );
  };

  const renderDeepLinkView = () => {
    if (isLoading) {
      return (
        <Card>
          <CardContent className="py-8 text-sm text-slate-600">
            Loading vehicle details...
          </CardContent>
        </Card>
      );
    }

    if (loadError || !deepLinkData) {
      return (
        <Card>
          <CardHeader>
            <CardTitle>Vehicle Unavailable</CardTitle>
            <CardDescription>{loadError ?? 'This vehicle could not be loaded.'}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" onClick={() => onNavigate('/driver')}>
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Vehicles</span>
            </Button>
          </CardContent>
        </Card>
      );
    }

    const { vehicle, activeTrip } = deepLinkData;
    const ownedOpenTrip = findOwnedOpenTripForVehicle(vehicle.id);
    const inUseByAnother =
      vehicle.openTrip !== null && vehicle.openTrip.driverId !== user?.id;
    const driverBusyElsewhere =
      activeTrip !== null && activeTrip.vehicleId !== vehicle.id;

    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-3">
          <Button variant="outline" size="sm" onClick={() => onNavigate('/driver')}>
            <ArrowLeft className="w-4 h-4" />
            <span>All Vehicles</span>
          </Button>
        </div>

        {statusNotice && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
            <span>{statusNotice}</span>
          </div>
        )}

        <Card>
          <CardHeader>
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <QrCode className="w-3.5 h-3.5" />
                  <span>QR Vehicle Check-in</span>
                </div>
                <CardTitle className="mt-1 font-mono text-xl">
                  {vehicle.registrationNumber}
                </CardTitle>
                <CardDescription>
                  {vehicle.name} · {vehicle.brand} {vehicle.model} · {vehicle.fuelType}
                </CardDescription>
              </div>
              <div className="text-right shrink-0">
                <div className="text-[11px] text-slate-500">Last known reading</div>
                <div className="font-mono tabular-nums text-lg font-bold text-slate-900">
                  {vehicle.currentKm.toLocaleString('en-IN')} km
                </div>
                <div
                  className={`text-xs font-semibold ${
                    vehicle.availabilityStatus === 'Available'
                      ? 'text-emerald-700'
                      : 'text-amber-700'
                  }`}
                >
                  {inUseByAnother
                    ? 'In use: take over'
                    : vehicle.availabilityStatus}
                </div>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {ownedOpenTrip ? (
              <div className="space-y-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm space-y-1.5">
                  <div className="font-semibold text-slate-900">
                    Continue Your {formatStatusText(ownedOpenTrip.status)} Trip
                  </div>
                  <div className="text-xs text-slate-600">
                    Start:{' '}
                    <span className="font-mono tabular-nums font-medium text-slate-900">
                      {ownedOpenTrip.startKm.toLocaleString('en-IN')} km
                    </span>{' '}
                    · {formatKolkataDateTime(ownedOpenTrip.startTime)}
                  </div>
                  <div className="text-xs text-slate-700">Purpose: {ownedOpenTrip.purpose}</div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Button size="lg" onClick={() => setEndTarget(ownedOpenTrip)}>
                    {ownedOpenTrip.status === 'AWAITING_READING'
                      ? 'Continue: Enter Reading'
                      : 'Continue: End Trip'}
                  </Button>
                  {ownedOpenTrip.status === 'AWAITING_READING' && !driverBusyElsewhere && (
                    <Button
                      variant="outline"
                      size="lg"
                      onClick={() =>
                        setTakeoverTarget({ vehicle, mode: 'close_awaiting' })
                      }
                    >
                      <Camera className="w-4 h-4" />
                      <span>Close &amp; Start New Trip</span>
                    </Button>
                  )}
                  {ownedOpenTrip.status === 'ACTIVE' && (
                    <Button
                      variant="outline"
                      size="lg"
                      onClick={() => setAwaitingTarget(ownedOpenTrip)}
                    >
                      <Clock className="w-4 h-4" />
                      <span>I Don&apos;t Have Reading</span>
                    </Button>
                  )}
                </div>
                <div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-red-700 hover:bg-red-50"
                    onClick={() => setCancelTarget(ownedOpenTrip)}
                  >
                    <Ban className="w-4 h-4" />
                    <span>Cancel Trip</span>
                  </Button>
                </div>
              </div>
            ) : inUseByAnother && vehicle.openTrip ? (
              <div className="space-y-4">
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 space-y-1">
                  <div className="flex items-center gap-2 font-semibold">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
                    <span>
                      In use: take over · Previous driver: {vehicle.openTrip.driverName}
                    </span>
                  </div>
                  <div className="text-xs font-mono tabular-nums">
                    Started at {vehicle.openTrip.startKm.toLocaleString('en-IN')} km ·{' '}
                    {formatKolkataDateTime(vehicle.openTrip.startTime)}
                  </div>
                  <div className="text-xs">
                    Warning: this trip may still be running. Taking over requires the current
                    odometer reading and an odometer photo.
                  </div>
                </div>

                {driverBusyElsewhere && activeTrip ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                    End or pause your active trip on{' '}
                    <strong className="font-mono">{activeTrip.vehicleRegistration}</strong> before
                    taking over this vehicle.
                  </div>
                ) : (
                  <Button
                    size="lg"
                    className="w-full sm:w-auto"
                    onClick={() => setTakeoverTarget({ vehicle, mode: 'takeover' })}
                  >
                    <ArrowRightLeft className="w-4 h-4" />
                    <span>Take Over Vehicle</span>
                  </Button>
                )}
              </div>
            ) : driverBusyElsewhere && activeTrip ? (
              <div className="space-y-3">
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
                  You already have an active trip on{' '}
                  <strong className="font-mono">{activeTrip.vehicleRegistration}</strong>. End it
                  or mark it Awaiting Reading before starting a trip on{' '}
                  <strong className="font-mono">{vehicle.registrationNumber}</strong>.
                </div>
                <Button size="lg" variant="outline" onClick={() => setEndTarget(activeTrip)}>
                  End {activeTrip.vehicleRegistration} Trip
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-3">
                <Button
                  size="lg"
                  className="w-full sm:w-auto"
                  onClick={() => setStartTarget(vehicle)}
                >
                  <Play className="w-4 h-4" />
                  <span>Start Trip on {vehicle.registrationNumber}</span>
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="sticky top-0 z-30 h-13 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-6 min-w-0">
          <button
            type="button"
            onClick={() => onNavigate('/driver')}
            className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            FleetKM
          </button>

          <nav className="hidden md:flex items-center gap-5 text-sm font-medium">
            <button
              type="button"
              onClick={() => onNavigate('/driver')}
              className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activeTab === 'home' && !hasDeepLink && !deniedAdminAccess
                  ? 'text-slate-900 underline underline-offset-4'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Vehicles
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/driver/trips')}
              className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activeTab === 'trips' && !hasDeepLink && !deniedAdminAccess
                  ? 'text-slate-900 underline underline-offset-4'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              My Trips
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/driver/account')}
              className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activeTab === 'account' && !hasDeepLink && !deniedAdminAccess
                  ? 'text-slate-900 underline underline-offset-4'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Account
            </button>
          </nav>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <PWAInstallButton compact />
          {user?.role === 'ADMIN' && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onNavigate('/admin')}
              className="hidden sm:inline-flex"
            >
              Admin Console
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={handleSignOut}>
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </Button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-6 pb-24 md:pb-8">
        {deniedAdminAccess ? (
          <Card className="max-w-lg mx-auto">
            <CardHeader>
              <div className="flex items-center gap-2 text-red-700">
                <ShieldAlert className="w-5 h-5 shrink-0" />
                <CardTitle className="text-red-700">Access Restricted (403)</CardTitle>
              </div>
              <CardDescription>
                Driver accounts cannot open administrator pages or modify fleet settings.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button onClick={() => onNavigate('/driver')}>Return to Driver Home</Button>
            </CardContent>
          </Card>
        ) : hasDeepLink ? (
          renderDeepLinkView()
        ) : activeTab === 'account' ? (
          <div className="space-y-6">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Driver Account</h1>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <span>{user?.name}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{user?.username}</span>
                <span aria-hidden="true">·</span>
                <span>Role: {user?.role}</span>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-700 font-medium">
                  {user?.isActive ? 'Active' : 'Inactive'}
                </span>
              </div>
            </div>

            <Card>
              <CardHeader>
                <CardTitle>Profile Details</CardTitle>
                <CardDescription>
                  Account information managed by your fleet administrator.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                  <div>
                    <dt className="text-slate-500">Full Name</dt>
                    <dd className="mt-1 font-medium text-slate-900">{user?.name}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Username / Phone</dt>
                    <dd className="mt-1 font-mono text-slate-900">{user?.username}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Access Level</dt>
                    <dd className="mt-1 font-medium text-slate-900">{user?.role}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Licence Expiry</dt>
                    <dd className="mt-1 font-mono tabular-nums text-slate-900">
                      {user?.licenceExpiry ?? 'Not recorded'}
                    </dd>
                  </div>
                </dl>

                <div className="pt-4 border-t border-slate-100 flex flex-wrap gap-3">
                  <PWAInstallButton />
                  {user?.role === 'ADMIN' && (
                    <Button variant="outline" onClick={() => onNavigate('/admin')}>
                      Open Admin Console
                    </Button>
                  )}
                  <Button variant="danger" onClick={handleSignOut}>
                    <LogOut className="w-4 h-4" />
                    <span>Sign Out</span>
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        ) : activeTab === 'trips' ? (
          <div className="space-y-6">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900">My Trips</h1>
              <p className="mt-1 text-sm text-slate-600">
                Your trip log in Asia/Kolkata time. Estimated closures can be confirmed or disputed.
              </p>
            </div>

            {statusNotice && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
                <span>{statusNotice}</span>
              </div>
            )}

            {loadError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                {loadError}
              </div>
            )}

            {renderRemindersCard()}

            {token && (
              <DriverTripsAndReports
                token={token}
                vehicles={homeData?.vehicles ?? []}
                incompleteTripHours={homeData?.settings.incompleteTripHours ?? 12}
                refreshSignal={refreshSignal}
                ackBusyTripId={ackBusyTripId}
                onAcknowledgeEstimate={handleAcknowledgeEstimate}
                onSelectEndTrip={(t) => setEndTarget(t)}
                onSelectAwaitingTrip={(t) => setAwaitingTarget(t)}
                onSelectCancelTrip={(t) => setCancelTarget(t)}
                onSelectDisputeTrip={(t) => setDisputeTarget(t)}
                onSelectPhotoTrip={(t) => setPhotoPreviewTrip(t)}
                onNavigateVehicles={() => onNavigate('/driver')}
              />
            )}

            {(homeData?.myCorrectionRequests.length ?? 0) > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">My Correction Requests</CardTitle>
                </CardHeader>
                <CardContent className="divide-y divide-slate-100 p-0">
                  {homeData?.myCorrectionRequests.map((req) => (
                    <div key={req.id} className="p-4 sm:px-6 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-slate-900">
                          {req.vehicleRegistration} · Trip #{req.tripId}
                        </span>
                        <span
                          className={`font-semibold ${
                            req.status === 'APPROVED'
                              ? 'text-emerald-700'
                              : req.status === 'REJECTED'
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {req.status}
                        </span>
                      </div>
                      <div className="font-mono tabular-nums text-slate-700">
                        Requested End KM: {req.requestedEndKm?.toLocaleString('en-IN') ?? '—'} km
                        (was {req.tripEndKm?.toLocaleString('en-IN') ?? '—'} km)
                      </div>
                      <div className="text-slate-600">Reason: {req.reason}</div>
                      {req.reviewNote && (
                        <div className="text-slate-700">Admin note: {req.reviewNote}</div>
                      )}
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Fleet Vehicles</h1>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span>Signed in as {user?.name}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    Confirm over {homeData?.settings.confirmDistanceKm ?? 500} km
                  </span>
                </div>
              </div>

              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  aria-label="Filter vehicles"
                  placeholder="Search vehicle or plate..."
                  value={vehicleSearch}
                  onChange={(e) => setVehicleSearch(e.target.value)}
                  className="pl-10"
                />
              </div>
            </div>

            {statusNotice && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
                <span>{statusNotice}</span>
              </div>
            )}

            {loadError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                {loadError}
              </div>
            )}

            {renderRemindersCard()}

            {homeData?.activeTrip && (
              <Card className="border-slate-900">
                <CardHeader>
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wide text-blue-700">
                        Active Trip
                        {homeData.activeTrip.isOverdueIncomplete &&
                          ` · Over ${homeData.settings.incompleteTripHours}h`}
                      </div>
                      <CardTitle className="mt-0.5 font-mono">
                        {homeData.activeTrip.vehicleRegistration} ·{' '}
                        {homeData.activeTrip.vehicleName}
                      </CardTitle>
                    </div>
                    <div className="font-mono tabular-nums text-sm font-semibold text-slate-900">
                      Start: {homeData.activeTrip.startKm.toLocaleString('en-IN')} km
                    </div>
                  </div>
                  <CardDescription>
                    {homeData.activeTrip.purpose} ·{' '}
                    {formatKolkataDateTime(homeData.activeTrip.startTime)}
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-wrap gap-3">
                  <Button onClick={() => setEndTarget(homeData.activeTrip)}>End Trip</Button>
                  <Button
                    variant="outline"
                    onClick={() => setAwaitingTarget(homeData.activeTrip)}
                  >
                    <Clock className="w-4 h-4" />
                    <span>I Don&apos;t Have the Reading</span>
                  </Button>
                  <Button
                    variant="ghost"
                    className="text-red-700 hover:bg-red-50"
                    onClick={() => setCancelTarget(homeData.activeTrip)}
                  >
                    <Ban className="w-4 h-4" />
                    <span>Cancel Trip</span>
                  </Button>
                </CardContent>
              </Card>
            )}

            {(homeData?.awaitingReadingTrips.length ?? 0) > 0 && (
              <Card className="border-amber-300 bg-amber-50/40">
                <CardHeader>
                  <CardTitle className="text-base text-amber-950">
                    Trips Awaiting Ending Reading
                  </CardTitle>
                  <CardDescription className="text-amber-900">
                    These vehicles remain reserved until you enter the final reading, or close as
                    Estimated with a photo when starting a new trip.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  {homeData?.awaitingReadingTrips.map((trip) => {
                    const matchedVehicle = homeData.vehicles.find((v) => v.id === trip.vehicleId);
                    return (
                      <div
                        key={trip.id}
                        className="rounded-lg border border-amber-200 bg-white p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                      >
                        <div className="space-y-0.5">
                          <div className="font-mono font-semibold text-slate-900">
                            {trip.vehicleRegistration} · {trip.vehicleName}
                          </div>
                          <div className="text-xs text-slate-600 font-mono tabular-nums">
                            Start {trip.startKm.toLocaleString('en-IN')} km ·{' '}
                            {formatKolkataDateTime(trip.startTime)}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" onClick={() => setEndTarget(trip)}>
                            Enter Reading
                          </Button>
                          {matchedVehicle && !homeData.activeTrip && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                setTakeoverTarget({
                                  vehicle: matchedVehicle,
                                  mode: 'close_awaiting',
                                })
                              }
                            >
                              <Camera className="w-3.5 h-3.5" />
                              <span>Close &amp; Start New</span>
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-red-700 hover:bg-red-50"
                            onClick={() => setCancelTarget(trip)}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader>
                <CardTitle>Active Vehicles</CardTitle>
                <CardDescription>
                  Select an available vehicle to start a trip, or take over an open vehicle with an
                  odometer photo.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                {isLoading ? (
                  <div className="p-6 text-sm text-slate-500">Loading vehicles...</div>
                ) : filteredVehicles.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-600">
                    No active vehicles match your filter.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {filteredVehicles.map((v) => {
                      const ownedOpen = findOwnedOpenTripForVehicle(v.id);
                      const isAvailable = v.availabilityStatus === 'Available';
                      const openByAnother = v.openTrip !== null && v.openTrip.driverId !== user?.id;
                      const canStart = isAvailable && !homeData?.activeTrip;
                      const canTakeOver = openByAnother && !homeData?.activeTrip;

                      return (
                        <div
                          key={v.id}
                          className="px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-semibold text-slate-900">
                                {v.registrationNumber}
                              </span>
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span className="font-medium text-slate-900 truncate">{v.name}</span>
                            </div>
                            <div className="text-xs text-slate-600">
                              {v.brand} {v.model} · {v.vehicleType} · {v.fuelType}
                            </div>
                            {v.openTrip && (
                              <div className="text-xs text-amber-800 space-y-0.5">
                                <div className="font-mono tabular-nums">
                                  Previous driver: {v.openTrip.driverName} · Start{' '}
                                  {v.openTrip.startKm.toLocaleString('en-IN')} km ·{' '}
                                  {formatKolkataDateTime(v.openTrip.startTime)}
                                </div>
                                {openByAnother && (
                                  <div className="text-amber-700">
                                    Warning: trip may still be running (
                                    {v.openTrip.status === 'AWAITING_READING'
                                      ? 'awaiting reading'
                                      : 'active'}
                                    )
                                  </div>
                                )}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                            <div className="text-left sm:text-right">
                              <div className="font-mono tabular-nums font-semibold text-slate-900">
                                {v.currentKm.toLocaleString('en-IN')} km
                              </div>
                              <div
                                className={`text-xs font-medium ${
                                  isAvailable ? 'text-emerald-700' : 'text-amber-700'
                                }`}
                              >
                                {openByAnother ? 'In use: take over' : v.availabilityStatus}
                              </div>
                            </div>

                            {ownedOpen ? (
                              <div className="flex flex-wrap gap-2 justify-end">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setEndTarget(ownedOpen)}
                                >
                                  {ownedOpen.status === 'AWAITING_READING'
                                    ? 'Enter Reading'
                                    : 'End Trip'}
                                </Button>
                                {ownedOpen.status === 'AWAITING_READING' &&
                                  !homeData?.activeTrip && (
                                    <Button
                                      size="sm"
                                      onClick={() =>
                                        setTakeoverTarget({
                                          vehicle: v,
                                          mode: 'close_awaiting',
                                        })
                                      }
                                    >
                                      Close &amp; Start
                                    </Button>
                                  )}
                              </div>
                            ) : openByAnother ? (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={!canTakeOver}
                                onClick={() => {
                                  setStatusNotice(null);
                                  setTakeoverTarget({ vehicle: v, mode: 'takeover' });
                                }}
                              >
                                <ArrowRightLeft className="w-3.5 h-3.5" />
                                <span>Take Over</span>
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                disabled={!canStart}
                                onClick={() => {
                                  setStatusNotice(null);
                                  setStartTarget(v);
                                }}
                              >
                                Start Trip
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </main>

      <nav
        aria-label="Driver navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-14 bg-white border-t border-slate-200 grid grid-cols-3"
      >
        <button
          type="button"
          onClick={() => onNavigate('/driver')}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-xs font-medium cursor-pointer ${
            activeTab === 'home' && !hasDeepLink && !deniedAdminAccess
              ? 'text-slate-900'
              : 'text-slate-500'
          }`}
        >
          <Home className="w-5 h-5" />
          <span>Vehicles</span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('/driver/trips')}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-xs font-medium cursor-pointer ${
            activeTab === 'trips' && !hasDeepLink && !deniedAdminAccess
              ? 'text-slate-900'
              : 'text-slate-500'
          }`}
        >
          <ListChecks className="w-5 h-5" />
          <span>My Trips</span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('/driver/account')}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-xs font-medium cursor-pointer ${
            activeTab === 'account' && !hasDeepLink && !deniedAdminAccess
              ? 'text-slate-900'
              : 'text-slate-500'
          }`}
        >
          <User className="w-5 h-5" />
          <span>Account</span>
        </button>
      </nav>

      {token && startTarget && homeData && (
        <StartTripModal
          token={token}
          vehicle={startTarget}
          settings={homeData.settings}
          onClose={() => setStartTarget(null)}
          onStarted={(trip) => {
            setStartTarget(null);
            setStatusNotice(
              `Started trip on ${trip.vehicleRegistration} at ${trip.startKm.toLocaleString('en-IN')} km.`
            );
            void loadWorkspace();
          }}
        />
      )}

      {token && takeoverTarget && homeData && (
        <TakeoverTripModal
          token={token}
          vehicle={takeoverTarget.vehicle}
          settings={homeData.settings}
          mode={takeoverTarget.mode}
          onClose={() => setTakeoverTarget(null)}
          onCompleted={({ closedTrip, newTrip }) => {
            setTakeoverTarget(null);
            setStatusNotice(
              `Closed trip #${closedTrip.id} (${closedTrip.distance?.toLocaleString('en-IN') ?? 0} km · Estimated) and started your trip on ${newTrip.vehicleRegistration} at ${newTrip.startKm.toLocaleString('en-IN')} km.`
            );
            void loadWorkspace();
          }}
        />
      )}

      {token && endTarget && homeData && (
        <EndTripModal
          token={token}
          trip={endTarget}
          settings={homeData.settings}
          onClose={() => setEndTarget(null)}
          onEnded={(trip) => {
            setEndTarget(null);
            setStatusNotice(
              `Completed trip on ${trip.vehicleRegistration} (${trip.distance?.toLocaleString('en-IN') ?? 0} km · ${trip.isEstimated ? 'Estimated' : 'Confirmed'}).`
            );
            void loadWorkspace();
          }}
        />
      )}

      {token && awaitingTarget && (
        <AwaitingReadingModal
          token={token}
          trip={awaitingTarget}
          onClose={() => setAwaitingTarget(null)}
          onUpdated={(trip) => {
            setAwaitingTarget(null);
            setStatusNotice(
              `${trip.vehicleRegistration} marked Awaiting Reading. You can now start another trip.`
            );
            void loadWorkspace();
          }}
        />
      )}

      {token && cancelTarget && (
        <CancelTripModal
          token={token}
          trip={cancelTarget}
          onClose={() => setCancelTarget(null)}
          onCancelled={(trip) => {
            setCancelTarget(null);
            setStatusNotice(`Cancelled trip on ${trip.vehicleRegistration}.`);
            void loadWorkspace();
          }}
        />
      )}

      {token && disputeTarget && (
        <DisputeEstimatedTripModal
          token={token}
          trip={disputeTarget}
          onClose={() => setDisputeTarget(null)}
          onSubmitted={(req) => {
            setDisputeTarget(null);
            setStatusNotice(
              `Submitted correction request #${req.id} for ${req.vehicleRegistration}.`
            );
            void loadWorkspace();
          }}
        />
      )}

      {token && photoPreviewTrip && (
        <PhotoPreviewModal
          token={token}
          apiPath={`/api/trips/${photoPreviewTrip.id}/photo`}
          title={`Odometer Photo · ${photoPreviewTrip.vehicleRegistration}`}
          subtitle={`Trip #${photoPreviewTrip.id} · ${photoPreviewTrip.driverName}`}
          onClose={() => setPhotoPreviewTrip(null)}
        />
      )}
    </div>
  );
}
