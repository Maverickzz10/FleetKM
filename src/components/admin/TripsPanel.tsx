import { useCallback, useEffect, useState } from 'react';
import { Ban, Camera, CheckCircle2, ChevronLeft, ChevronRight, Download, Edit3, RotateCcw, X } from 'lucide-react';
import {
  ApiError,
  apiRequest,
  downloadAuthorizedCsv,
  type AdminCorrectionPreview,
  type ClientUser,
  type FleetSettings,
  type PaginationInfo,
  type TripHistoryResponse,
  type TripItem,
  type TripStatus,
  type VehicleItem,
} from '../../lib/api';
import { formatKolkataDateTime } from '../../lib/dateTime';
import { CancelTripModal } from '../driver/TripModals';
import { PhotoPreviewModal } from '../shared/PhotoPreviewModal';
import { Button } from '../ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Input } from '../ui/input';
import { Label } from '../ui/label';

interface TripsPanelProps {
  token: string;
}

type AdminTripFilter = 'ALL' | 'INCOMPLETE' | TripStatus;

const STATUS_OPTIONS: Array<{ value: AdminTripFilter; label: string }> = [
  { value: 'ALL', label: 'All' },
  { value: 'INCOMPLETE', label: 'Incomplete (>12h)' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'AWAITING_READING', label: 'Awaiting Reading' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

function formatTripStatus(status: TripStatus): string {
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

interface AdminCloseTripModalProps {
  token: string;
  trip: TripItem;
  confirmDistanceKm: number;
  onClose: () => void;
  onClosed: (trip: TripItem) => void;
}

function AdminCloseTripModal({
  token,
  trip,
  confirmDistanceKm,
  onClose,
  onClosed,
}: AdminCloseTripModalProps) {
  const [endKmText, setEndKmText] = useState(String(trip.startKm));
  const [reason, setReason] = useState('');
  const [confirmedAtActualEnd, setConfirmedAtActualEnd] = useState(false);
  const [confirmLargeDistance, setConfirmLargeDistance] = useState(false);
  const [requiresConfirmation, setRequiresConfirmation] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedEndKm = Number(endKmText);
  const isValidWholeKm =
    endKmText.trim() !== '' && Number.isInteger(parsedEndKm) && parsedEndKm >= 0;
  const distanceKm = isValidWholeKm ? parsedEndKm - trip.startKm : 0;
  const exceedsDistanceLimit = distanceKm > confirmDistanceKm;

  useEffect(() => {
    if (!exceedsDistanceLimit) {
      setConfirmLargeDistance(false);
      setRequiresConfirmation(false);
    }
  }, [exceedsDistanceLimit]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setError(null);

    if (!isValidWholeKm) {
      setError('Enter the ending odometer reading as a whole number of kilometres.');
      return;
    }
    if (parsedEndKm < trip.startKm) {
      setError(
        `Ending reading (${parsedEndKm.toLocaleString('en-IN')} km) cannot be lower than starting reading (${trip.startKm.toLocaleString('en-IN')} km).`
      );
      return;
    }
    if (reason.trim().length < 3) {
      setError('Provide a reason for closing this trip (at least 3 characters).');
      return;
    }
    if ((exceedsDistanceLimit || requiresConfirmation) && !confirmLargeDistance) {
      setRequiresConfirmation(true);
      setError(
        `Trip distance of ${distanceKm.toLocaleString('en-IN')} km exceeds ${confirmDistanceKm.toLocaleString('en-IN')} km. Tick the confirmation box to proceed.`
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiRequest<{ trip: TripItem }>(`/api/trips/${trip.id}/admin-close`, {
        method: 'POST',
        token,
        body: {
          endKm: parsedEndKm,
          reason: reason.trim(),
          confirmedAtActualEnd,
          confirmLargeDistance,
        },
      });
      onClosed(res.trip);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CONFIRMATION_REQUIRED') {
        setRequiresConfirmation(true);
      }
      setError(err instanceof ApiError ? err.message : 'Unable to close trip.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-close-trip-title"
      className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-slate-200 max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="admin-close-trip-title"
              className="text-base font-semibold text-slate-900 truncate"
            >
              Close Open Trip · {trip.vehicleRegistration}
            </h2>
            <p className="text-xs text-slate-600 truncate">
              {trip.driverName} · Start{' '}
              <span className="font-mono tabular-nums">
                {trip.startKm.toLocaleString('en-IN')} km
              </span>
            </p>
          </div>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto px-5 py-5 space-y-4" noValidate>
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
            >
              {error}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="admin-close-end-km">Ending Odometer (whole km)</Label>
            <Input
              id="admin-close-end-km"
              type="number"
              inputMode="numeric"
              min={trip.startKm}
              value={endKmText}
              onChange={(e) => setEndKmText(e.target.value)}
            />
            {isValidWholeKm && parsedEndKm >= trip.startKm && (
              <div className="text-xs font-mono tabular-nums text-slate-600">
                Calculated distance: {distanceKm.toLocaleString('en-IN')} km
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="admin-close-reason">Closure Reason (required)</Label>
            <Input
              id="admin-close-reason"
              placeholder="e.g. Driver handed keys to office; odometer checked in garage"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          <label className="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmedAtActualEnd}
              onChange={(e) => setConfirmedAtActualEnd(e.target.checked)}
              className="mt-1 h-4 w-4 rounded border-slate-300"
            />
            <span>
              I confirm this reading is from the actual end of the trip (leave unchecked to mark as{' '}
              <strong>Estimated</strong> for driver review).
            </span>
          </label>

          {(exceedsDistanceLimit || requiresConfirmation) && (
            <label className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmLargeDistance}
                onChange={(e) => setConfirmLargeDistance(e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-amber-400"
              />
              <span>
                I confirm the large distance of{' '}
                <strong className="font-mono tabular-nums">
                  {distanceKm.toLocaleString('en-IN')} km
                </strong>
                .
              </span>
            </label>
          )}

          <div className="pt-3 border-t border-slate-100 flex justify-end gap-3">
            <Button variant="outline" onClick={onClose} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? 'Closing...' : 'Close Trip'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface AdminCorrectTripModalProps {
  token: string;
  trip: TripItem;
  onClose: () => void;
  onCorrected: (trip: TripItem) => void;
}

function AdminCorrectTripModal({
  token,
  trip,
  onClose,
  onCorrected,
}: AdminCorrectTripModalProps) {
  const [startKmText, setStartKmText] = useState(String(trip.startKm));
  const [endKmText, setEndKmText] = useState(trip.endKm !== null ? String(trip.endKm) : '');
  const [prevEndKmText, setPrevEndKmText] = useState<string>('');
  const [nextStartKmText, setNextStartKmText] = useState<string>('');
  const [hasInitializedNeighbors, setHasInitializedNeighbors] = useState(false);
  const [preview, setPreview] = useState<AdminCorrectionPreview | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(true);
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasEndKm = trip.endKm !== null;

  const prevPreviewTrip = preview?.affectedTrips.find((t) => t.relation === 'previous') ?? null;
  const nextPreviewTrip = preview?.affectedTrips.find((t) => t.relation === 'next') ?? null;

  useEffect(() => {
    let cancelled = false;

    const timer = window.setTimeout(async () => {
      setIsPreviewLoading(true);
      try {
        const payload: Record<string, number> = {};
        const parsedStart = Number(startKmText);
        if (startKmText.trim() !== '' && Number.isInteger(parsedStart) && parsedStart >= 0) {
          payload.startKm = parsedStart;
        }
        if (hasEndKm && endKmText.trim() !== '') {
          const parsedEnd = Number(endKmText);
          if (Number.isInteger(parsedEnd) && parsedEnd >= 0) {
            payload.endKm = parsedEnd;
          }
        }
        if (hasInitializedNeighbors && prevEndKmText.trim() !== '') {
          const parsedPrevEnd = Number(prevEndKmText);
          if (Number.isInteger(parsedPrevEnd) && parsedPrevEnd >= 0) {
            payload.previousTripEndKm = parsedPrevEnd;
          }
        }
        if (hasInitializedNeighbors && nextStartKmText.trim() !== '') {
          const parsedNextStart = Number(nextStartKmText);
          if (Number.isInteger(parsedNextStart) && parsedNextStart >= 0) {
            payload.nextTripStartKm = parsedNextStart;
          }
        }

        const res = await apiRequest<{ preview: AdminCorrectionPreview }>(
          `/api/admin/trips/${trip.id}/correct/preview`,
          {
            method: 'POST',
            token,
            body: payload,
          }
        );

        if (cancelled) return;
        setPreview(res.preview);
        if (!hasInitializedNeighbors) {
          const pTrip = res.preview.affectedTrips.find((t) => t.relation === 'previous');
          const nTrip = res.preview.affectedTrips.find((t) => t.relation === 'next');
          if (pTrip && pTrip.oldEndKm !== null) {
            setPrevEndKmText(String(pTrip.oldEndKm));
          }
          if (nTrip) {
            setNextStartKmText(String(nTrip.oldStartKm));
          }
          setHasInitializedNeighbors(true);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Unable to calculate preview.');
        }
      } finally {
        if (!cancelled) {
          setIsPreviewLoading(false);
        }
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    token,
    trip.id,
    hasEndKm,
    startKmText,
    endKmText,
    prevEndKmText,
    nextStartKmText,
    hasInitializedNeighbors,
  ]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setError(null);

    const parsedStart = Number(startKmText);
    if (startKmText.trim() === '' || !Number.isInteger(parsedStart) || parsedStart < 0) {
      setError('Enter a valid starting odometer reading in whole km.');
      return;
    }

    let parsedEnd: number | undefined;
    if (hasEndKm) {
      parsedEnd = Number(endKmText);
      if (endKmText.trim() === '' || !Number.isInteger(parsedEnd) || parsedEnd < 0) {
        setError('Enter a valid ending odometer reading in whole km.');
        return;
      }
    }

    let parsedPrevEnd: number | undefined;
    if (prevPreviewTrip && prevPreviewTrip.oldEndKm !== null && prevEndKmText.trim() !== '') {
      const n = Number(prevEndKmText);
      if (!Number.isInteger(n) || n < 0) {
        setError('Enter a valid previous trip ending KM in whole km.');
        return;
      }
      if (n !== prevPreviewTrip.oldEndKm) {
        parsedPrevEnd = n;
      }
    }

    let parsedNextStart: number | undefined;
    if (nextPreviewTrip && nextStartKmText.trim() !== '') {
      const n = Number(nextStartKmText);
      if (!Number.isInteger(n) || n < 0) {
        setError('Enter a valid next trip starting KM in whole km.');
        return;
      }
      if (n !== nextPreviewTrip.oldStartKm) {
        parsedNextStart = n;
      }
    }

    if (preview && !preview.valid) {
      setError(preview.errors[0] ?? 'Fix reading inconsistencies shown in the preview first.');
      return;
    }

    if (reason.trim().length < 3) {
      setError('Provide an audit reason for correcting these readings.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiRequest<{ trip: TripItem }>(`/api/admin/trips/${trip.id}/correct`, {
        method: 'POST',
        token,
        body: {
          startKm: parsedStart,
          ...(hasEndKm ? { endKm: parsedEnd } : {}),
          ...(parsedPrevEnd !== undefined ? { previousTripEndKm: parsedPrevEnd } : {}),
          ...(parsedNextStart !== undefined ? { nextTripStartKm: parsedNextStart } : {}),
          reason: reason.trim(),
        },
      });
      onCorrected(res.trip);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to correct trip readings.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-correct-trip-title"
      className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-xl border border-slate-200 max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="admin-correct-trip-title"
              className="text-base font-semibold text-slate-900 truncate"
            >
              Correct Readings · {trip.vehicleRegistration} (#{trip.id})
            </h2>
            <p className="text-xs text-slate-600 truncate">
              {trip.driverName} · Preview effect on neighbouring trips before saving
            </p>
          </div>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto px-5 py-5 space-y-4" noValidate>
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
            >
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="correct-start-km">Trip #{trip.id} Start KM</Label>
              <Input
                id="correct-start-km"
                type="number"
                inputMode="numeric"
                value={startKmText}
                onChange={(e) => setStartKmText(e.target.value)}
              />
            </div>

            {hasEndKm && (
              <div className="space-y-1.5">
                <Label htmlFor="correct-end-km">Trip #{trip.id} End KM</Label>
                <Input
                  id="correct-end-km"
                  type="number"
                  inputMode="numeric"
                  value={endKmText}
                  onChange={(e) => setEndKmText(e.target.value)}
                />
              </div>
            )}

            {prevPreviewTrip && prevPreviewTrip.oldEndKm !== null && (
              <div className="space-y-1.5">
                <Label htmlFor="correct-prev-end-km">
                  Linked Previous Trip #{prevPreviewTrip.tripId} End KM (optional)
                </Label>
                <Input
                  id="correct-prev-end-km"
                  type="number"
                  inputMode="numeric"
                  value={prevEndKmText}
                  onChange={(e) => setPrevEndKmText(e.target.value)}
                />
              </div>
            )}

            {nextPreviewTrip && (
              <div className="space-y-1.5">
                <Label htmlFor="correct-next-start-km">
                  Linked Next Trip #{nextPreviewTrip.tripId} Start KM (optional)
                </Label>
                <Input
                  id="correct-next-start-km"
                  type="number"
                  inputMode="numeric"
                  value={nextStartKmText}
                  onChange={(e) => setNextStartKmText(e.target.value)}
                />
              </div>
            )}
          </div>

          {/* Live neighbouring-trip preview */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                Preview Effect on Neighbouring Trips
              </span>
              {isPreviewLoading && (
                <span className="text-xs text-slate-500">Updating preview...</span>
              )}
            </div>

            {preview && preview.errors.length > 0 && (
              <div
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 space-y-1"
              >
                {preview.errors.map((errMsg) => (
                  <div key={errMsg}>{errMsg}</div>
                ))}
              </div>
            )}

            {preview && preview.warnings.length > 0 && preview.valid && (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 space-y-1">
                {preview.warnings.map((w) => (
                  <div key={w}>{w}</div>
                ))}
              </div>
            )}

            {preview && (
              <div className="space-y-2">
                {preview.affectedTrips.map((item) => (
                  <div
                    key={item.tripId}
                    className={`rounded-md border px-3 py-2 text-xs font-mono tabular-nums ${
                      item.changed
                        ? 'border-blue-200 bg-white text-slate-900'
                        : 'border-slate-200 bg-white/70 text-slate-600'
                    }`}
                  >
                    <div className="font-sans font-semibold flex items-center justify-between gap-2">
                      <span>
                        Trip #{item.tripId} · {item.driverName} (
                        {item.relation === 'target'
                          ? 'Selected'
                          : item.relation === 'previous'
                            ? 'Previous'
                            : 'Next'}
                        )
                      </span>
                      <span className="font-normal text-slate-500">{item.status}</span>
                    </div>
                    <div className="mt-1">
                      Readings: {item.newStartKm.toLocaleString('en-IN')} →{' '}
                      {item.newEndKm !== null ? item.newEndKm.toLocaleString('en-IN') : 'Open'} km
                      {item.newDistance !== null &&
                        ` · Distance: ${item.newDistance.toLocaleString('en-IN')} km`}
                      {item.oldDistance !== item.newDistance &&
                        item.oldDistance !== null &&
                        ` (was ${item.oldDistance.toLocaleString('en-IN')} km)`}
                    </div>
                    {item.newUnassignedAfterKm > 0 && (
                      <div className="text-amber-700">
                        Unassigned after this trip: +{item.newUnassignedAfterKm.toLocaleString('en-IN')} km
                      </div>
                    )}
                  </div>
                ))}

                <div className="text-xs font-mono tabular-nums text-slate-700 pt-1">
                  Vehicle Current KM: {preview.vehicleOldCurrentKm.toLocaleString('en-IN')} →{' '}
                  <strong className="text-slate-900">
                    {preview.vehicleNewCurrentKm.toLocaleString('en-IN')} km
                  </strong>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="correct-reason">Audit Reason (required)</Label>
            <Input
              id="correct-reason"
              placeholder="e.g. Fixed digit typo 251500 -> 25150"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          <div className="pt-3 border-t border-slate-100 flex justify-end gap-3">
            <Button variant="outline" onClick={onClose} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isSubmitting || isPreviewLoading || (preview !== null && !preview.valid)}
            >
              {isSubmitting ? 'Saving...' : 'Save Corrected Readings'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function TripsPanel({ token }: TripsPanelProps) {
  const [trips, setTrips] = useState<TripItem[]>([]);
  const [vehiclesList, setVehiclesList] = useState<VehicleItem[]>([]);
  const [driversList, setDriversList] = useState<ClientUser[]>([]);
  const [statusFilter, setStatusFilter] = useState<AdminTripFilter>('ALL');
  const [vehicleIdFilter, setVehicleIdFilter] = useState<string>('');
  const [driverIdFilter, setDriverIdFilter] = useState<string>('');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(20);
  const [pagination, setPagination] = useState<PaginationInfo>({
    page: 1,
    pageSize: 20,
    totalCount: 0,
    totalPages: 1,
  });
  const [confirmDistanceKm, setConfirmDistanceKm] = useState(500);
  const [incompleteHours, setIncompleteHours] = useState(12);
  const [isLoading, setIsLoading] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<TripItem | null>(null);
  const [closeTarget, setCloseTarget] = useState<TripItem | null>(null);
  const [correctTarget, setCorrectTarget] = useState<TripItem | null>(null);
  const [photoTrip, setPhotoTrip] = useState<TripItem | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [vRes, dRes, settingsRes] = await Promise.all([
          apiRequest<{ vehicles: VehicleItem[] }>('/api/admin/vehicles?status=all', { token }),
          apiRequest<{ drivers: ClientUser[] }>('/api/admin/drivers?status=all', { token }),
          apiRequest<{ settings: FleetSettings }>('/api/admin/settings', { token }),
        ]);
        if (!active) return;
        setVehiclesList(vRes.vehicles);
        setDriversList(dRes.drivers);
        setConfirmDistanceKm(settingsRes.settings.confirmDistanceKm);
        setIncompleteHours(settingsRes.settings.incompleteTripHours);
      } catch {
        // Non-blocking filter metadata load
      }
    })();
    return () => {
      active = false;
    };
  }, [token]);

  const buildFilterParams = useCallback(
    (includePaging: boolean) => {
      const params = new URLSearchParams();
      params.set('status', statusFilter);
      if (vehicleIdFilter) params.set('vehicleId', vehicleIdFilter);
      if (driverIdFilter) params.set('driverId', driverIdFilter);
      if (startDate) params.set('startDate', startDate);
      if (endDate) params.set('endDate', endDate);
      if (includePaging) {
        params.set('page', String(page));
        params.set('pageSize', String(pageSize));
      }
      return params;
    },
    [statusFilter, vehicleIdFilter, driverIdFilter, startDate, endDate, page, pageSize]
  );

  const loadTrips = useCallback(async () => {
    if (startDate && endDate && startDate > endDate) {
      setError('Start date cannot be after end date.');
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const params = buildFilterParams(true);
      const tripsRes = await apiRequest<TripHistoryResponse>(
        `/api/admin/trips?${params.toString()}`,
        { token }
      );
      setTrips(tripsRes.trips);
      setPagination(tripsRes.pagination);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load trips.');
    } finally {
      setIsLoading(false);
    }
  }, [token, buildFilterParams, startDate, endDate]);

  useEffect(() => {
    void loadTrips();
  }, [loadTrips]);

  const handleExportCsv = async () => {
    if (isExporting) return;
    if (startDate && endDate && startDate > endDate) {
      setError('Start date cannot be after end date.');
      return;
    }
    setIsExporting(true);
    setError(null);
    try {
      const params = buildFilterParams(false);
      await downloadAuthorizedCsv(
        token,
        `/api/admin/trips/export?${params.toString()}`,
        `fleet-trips-${startDate || 'all'}-to-${endDate || 'all'}.csv`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to export trips CSV.');
    } finally {
      setIsExporting(false);
    }
  };

  const hasCustomFilters =
    statusFilter !== 'ALL' ||
    vehicleIdFilter !== '' ||
    driverIdFilter !== '' ||
    startDate !== '' ||
    endDate !== '';

  const resetFilters = () => {
    setStatusFilter('ALL');
    setVehicleIdFilter('');
    setDriverIdFilter('');
    setStartDate('');
    setEndDate('');
    setPage(1);
  };

  const startEntry = pagination.totalCount === 0 ? 0 : (pagination.page - 1) * pagination.pageSize + 1;
  const endEntry = Math.min(pagination.totalCount, pagination.page * pagination.pageSize);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Trip History</h1>
          <p className="mt-1 text-sm text-slate-600">
            Filter trips by vehicle, driver, trip start date (Asia/Kolkata), and status. Overdue
            open trips exceed {incompleteHours}h.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          className="whitespace-nowrap shrink-0 self-start sm:self-auto"
          disabled={isExporting || isLoading}
          onClick={() => void handleExportCsv()}
        >
          <Download className="w-4 h-4" />
          <span>{isExporting ? 'Exporting...' : 'Export CSV'}</span>
        </Button>
      </div>

      <Card>
        <CardContent className="py-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="trip-filter-vehicle">Vehicle</Label>
              <select
                id="trip-filter-vehicle"
                value={vehicleIdFilter}
                onChange={(e) => {
                  setVehicleIdFilter(e.target.value);
                  setPage(1);
                }}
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
              <Label htmlFor="trip-filter-driver">Driver</Label>
              <select
                id="trip-filter-driver"
                value={driverIdFilter}
                onChange={(e) => {
                  setDriverIdFilter(e.target.value);
                  setPage(1);
                }}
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

            <div className="space-y-1.5">
              <Label htmlFor="trip-filter-start-date">Start Date From (IST)</Label>
              <Input
                id="trip-filter-start-date"
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setPage(1);
                }}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="trip-filter-end-date">Start Date To (IST)</Label>
              <Input
                id="trip-filter-end-date"
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setPage(1);
                }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {STATUS_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setStatusFilter(opt.value);
                    setPage(1);
                  }}
                  className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    statusFilter === opt.value
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.value === 'INCOMPLETE' ? `Incomplete (>${incompleteHours}h)` : opt.label}
                </button>
              ))}
            </div>

            {hasCustomFilters && (
              <Button variant="ghost" size="sm" onClick={resetFilters}>
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear Filters</span>
              </Button>
            )}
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

      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <CardTitle>Trip Register</CardTitle>
            <CardDescription>
              Grouped and filtered by trip start date in Asia/Kolkata. CSV exports match active
              filters.
            </CardDescription>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-600">
            Showing {startEntry}–{endEntry} of {pagination.totalCount}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-6 text-sm text-slate-500">Loading trips...</div>
          ) : trips.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <p className="text-sm text-slate-600">No trips match the active filters.</p>
              {hasCustomFilters && (
                <Button variant="outline" size="sm" onClick={resetFilters}>
                  Clear Filters
                </Button>
              )}
            </div>
          ) : (
            <>
              <div className="hidden lg:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                      <th className="py-3 px-4">Vehicle &amp; Driver</th>
                      <th className="py-3 px-4">Start → End (km)</th>
                      <th className="py-3 px-4 text-right">Distance</th>
                      <th className="py-3 px-4">Time (IST)</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {trips.map((t) => {
                      const isOpen = t.status === 'ACTIVE' || t.status === 'AWAITING_READING';
                      const canCorrect = t.status !== 'CANCELLED';
                      return (
                        <tr key={t.id} className="hover:bg-slate-50/60 align-top">
                          <td className="py-3 px-4">
                            <div className="font-mono font-semibold text-slate-900">
                              {t.vehicleRegistration}
                            </div>
                            <div className="text-xs text-slate-600">
                              {t.driverName} · {t.purpose}
                            </div>
                            {t.closedByName && (
                              <div className="text-[11px] text-slate-500">
                                Closed by {t.closedByName}
                                {t.closureType ? ` (${t.closureType.replace('_', ' ')})` : ''}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-800">
                            <div>
                              {t.startKm.toLocaleString('en-IN')} →{' '}
                              {t.endKm !== null ? t.endKm.toLocaleString('en-IN') : 'Open'}
                            </div>
                            {t.gapBeforeKm > 0 && (
                              <div className="text-amber-700">
                                Gap +{t.gapBeforeKm.toLocaleString('en-IN')} km
                              </div>
                            )}
                            {t.unassignedAfterKm > 0 && (
                              <div className="text-amber-700">
                                Unassigned +{t.unassignedAfterKm.toLocaleString('en-IN')} km
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                            {t.distance !== null ? `${t.distance.toLocaleString('en-IN')} km` : '—'}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600">
                            <div>Start: {formatKolkataDateTime(t.startTime)}</div>
                            {t.endTime && <div>End: {formatKolkataDateTime(t.endTime)}</div>}
                          </td>
                          <td className="py-3 px-4 text-xs">
                            <div
                              className={`font-medium ${
                                t.status === 'ACTIVE'
                                  ? 'text-blue-700'
                                  : t.status === 'AWAITING_READING'
                                    ? 'text-amber-700'
                                    : t.status === 'COMPLETED'
                                      ? 'text-emerald-700'
                                      : 'text-slate-500'
                              }`}
                            >
                              {formatTripStatus(t.status)}
                            </div>
                            {t.isOverdueIncomplete && (
                              <div className="text-red-700 font-medium">
                                Overdue (&gt;{incompleteHours}h)
                              </div>
                            )}
                            {t.status === 'COMPLETED' && (
                              <div className="text-slate-600">
                                {t.isEstimated ? 'Estimated' : 'Confirmed'}
                              </div>
                            )}
                            {t.needsReview && (
                              <div className="text-amber-700 font-medium">Needs review</div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              {t.hasPhoto && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setPhotoTrip(t)}
                                >
                                  <Camera className="w-3.5 h-3.5" />
                                  <span>Photo</span>
                                </Button>
                              )}
                              {isOpen && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setCloseTarget(t)}
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Close</span>
                                </Button>
                              )}
                              {canCorrect && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setCorrectTarget(t)}
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  <span>Correct KM</span>
                                </Button>
                              )}
                              {isOpen && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="text-red-700 hover:bg-red-50"
                                  onClick={() => setCancelTarget(t)}
                                >
                                  <Ban className="w-3.5 h-3.5" />
                                  <span>Cancel</span>
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="lg:hidden divide-y divide-slate-100">
                {trips.map((t) => {
                  const isOpen = t.status === 'ACTIVE' || t.status === 'AWAITING_READING';
                  const canCorrect = t.status !== 'CANCELLED';
                  return (
                    <div key={t.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="font-mono font-semibold text-slate-900">
                            {t.vehicleRegistration}
                          </div>
                          <div className="text-xs text-slate-600">
                            {t.driverName} · {t.purpose}
                          </div>
                          {t.closedByName && (
                            <div className="text-[11px] text-slate-500">
                              Closed by {t.closedByName}
                            </div>
                          )}
                        </div>
                        <div className="text-right text-xs">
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
                            {formatTripStatus(t.status)}
                          </div>
                          {t.isOverdueIncomplete && (
                            <div className="text-red-700 font-medium">
                              Overdue (&gt;{incompleteHours}h)
                            </div>
                          )}
                          {t.status === 'COMPLETED' && (
                            <div className="text-slate-600">
                              {t.isEstimated ? 'Estimated' : 'Confirmed'}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-slate-700">
                        <span>
                          {t.startKm.toLocaleString('en-IN')} →{' '}
                          {t.endKm !== null ? t.endKm.toLocaleString('en-IN') : 'Open'}
                        </span>
                        {t.distance !== null && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-slate-900">
                              {t.distance.toLocaleString('en-IN')} km
                            </span>
                          </>
                        )}
                        {t.gapBeforeKm > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-amber-700">
                              Gap +{t.gapBeforeKm.toLocaleString('en-IN')} km
                            </span>
                          </>
                        )}
                        {t.unassignedAfterKm > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-amber-700">
                              Unassigned +{t.unassignedAfterKm.toLocaleString('en-IN')} km
                            </span>
                          </>
                        )}
                      </div>

                      <div className="text-xs font-mono tabular-nums text-slate-500">
                        {formatKolkataDateTime(t.startTime)}
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {t.hasPhoto && (
                          <Button variant="outline" size="sm" onClick={() => setPhotoTrip(t)}>
                            <Camera className="w-3.5 h-3.5" />
                            <span>View Photo</span>
                          </Button>
                        )}
                        {isOpen && (
                          <Button variant="outline" size="sm" onClick={() => setCloseTarget(t)}>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Close Trip</span>
                          </Button>
                        )}
                        {canCorrect && (
                          <Button variant="outline" size="sm" onClick={() => setCorrectTarget(t)}>
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Correct KM</span>
                          </Button>
                        )}
                        {isOpen && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="text-red-700"
                            onClick={() => setCancelTarget(t)}
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>Cancel</span>
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Pagination bar */}
              <div className="px-4 sm:px-6 py-3 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-slate-50/50">
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <span>Rows per page:</span>
                  <select
                    aria-label="Rows per page"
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
                    disabled={page <= 1 || isLoading}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Previous</span>
                  </Button>
                  <span className="text-xs font-mono tabular-nums text-slate-700 px-2">
                    Page {pagination.page} of {pagination.totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= pagination.totalPages || isLoading}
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

      {closeTarget && (
        <AdminCloseTripModal
          token={token}
          trip={closeTarget}
          confirmDistanceKm={confirmDistanceKm}
          onClose={() => setCloseTarget(null)}
          onClosed={() => {
            setCloseTarget(null);
            void loadTrips();
          }}
        />
      )}

      {correctTarget && (
        <AdminCorrectTripModal
          token={token}
          trip={correctTarget}
          onClose={() => setCorrectTarget(null)}
          onCorrected={() => {
            setCorrectTarget(null);
            void loadTrips();
          }}
        />
      )}

      {cancelTarget && (
        <CancelTripModal
          token={token}
          trip={cancelTarget}
          onClose={() => setCancelTarget(null)}
          onCancelled={() => {
            setCancelTarget(null);
            void loadTrips();
          }}
        />
      )}

      {photoTrip && (
        <PhotoPreviewModal
          token={token}
          apiPath={`/api/trips/${photoTrip.id}/photo`}
          title={`Odometer Photo · ${photoTrip.vehicleRegistration}`}
          subtitle={`Trip #${photoTrip.id} · ${photoTrip.driverName}`}
          onClose={() => setPhotoTrip(null)}
        />
      )}
    </div>
  );
}
