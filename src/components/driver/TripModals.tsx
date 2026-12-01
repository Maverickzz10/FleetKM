import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle2, WifiOff, X } from 'lucide-react';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import {
  ApiError,
  apiRequest,
  type CorrectionRequestItem,
  type DriverVehicleItem,
  type FleetSettings,
  type TripItem,
} from '../../lib/api';
import { formatKolkataDateTime } from '../../lib/dateTime';
import { OdometerPhotoPicker } from '../shared/OdometerPhotoPicker';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';

function createClientRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function ModalOfflineNotice({ isOnline }: { isOnline: boolean }) {
  if (isOnline) return null;
  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs sm:text-sm text-amber-950"
    >
      <WifiOff className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
      <span>
        You are offline. Nothing will submit right now, and everything you typed stays on screen
        until your signal returns.
      </span>
    </div>
  );
}

interface StartTripModalProps {
  token: string;
  vehicle: DriverVehicleItem;
  settings: FleetSettings;
  onClose: () => void;
  onStarted: (trip: TripItem) => void;
}

export function StartTripModal({
  token,
  vehicle,
  settings,
  onClose,
  onStarted,
}: StartTripModalProps) {
  const isOnline = useOnlineStatus();
  const [startKmText, setStartKmText] = useState(String(vehicle.currentKm));
  const [purpose, setPurpose] = useState('');
  const [confirmLargeGap, setConfirmLargeGap] = useState(false);
  const [requiresConfirmation, setRequiresConfirmation] = useState(false);
  const [step, setStep] = useState<'edit' | 'confirm'>('edit');
  const [clientRequestId] = useState(() => createClientRequestId());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedKm = Number(startKmText);
  const isValidWholeKm =
    startKmText.trim() !== '' && Number.isInteger(parsedKm) && parsedKm >= 0;
  const gapKm = isValidWholeKm ? parsedKm - vehicle.currentKm : 0;
  const exceedsGapLimit = gapKm > settings.confirmDistanceKm;

  useEffect(() => {
    if (!exceedsGapLimit) {
      setConfirmLargeGap(false);
      setRequiresConfirmation(false);
    }
  }, [exceedsGapLimit]);

  const validateInputs = (): boolean => {
    setError(null);
    if (!isValidWholeKm) {
      setError('Enter the starting odometer reading as a whole number of kilometres.');
      return false;
    }
    if (parsedKm < vehicle.currentKm) {
      setError(
        `Start reading (${parsedKm.toLocaleString('en-IN')} km) cannot be lower than the vehicle's last known reading (${vehicle.currentKm.toLocaleString('en-IN')} km).`
      );
      return false;
    }
    if (purpose.trim().length < 2) {
      setError('Enter the trip purpose or destination.');
      return false;
    }
    if ((exceedsGapLimit || requiresConfirmation) && !confirmLargeGap) {
      setRequiresConfirmation(true);
      setError(
        `Unlogged gap of ${gapKm.toLocaleString('en-IN')} km exceeds ${settings.confirmDistanceKm.toLocaleString('en-IN')} km. Tick the confirmation box to proceed.`
      );
      return false;
    }
    return true;
  };

  const handleReviewStep = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateInputs()) return;
    setStep('confirm');
  };

  const handleConfirmSubmit = async () => {
    if (isSubmitting) return;
    if (!validateInputs()) {
      setStep('edit');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiRequest<{ trip: TripItem }>('/api/trips/start', {
        method: 'POST',
        token,
        body: {
          vehicleId: vehicle.id,
          startKm: parsedKm,
          purpose: purpose.trim(),
          confirmLargeGap,
          clientRequestId,
        },
      });
      onStarted(res.trip);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CONFIRMATION_REQUIRED') {
        setRequiresConfirmation(true);
        setStep('edit');
      }
      setError(err instanceof ApiError ? err.message : 'Unable to start trip.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="start-trip-title"
      className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-slate-200 max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 id="start-trip-title" className="text-base font-semibold text-slate-900 truncate">
              Start Trip · {vehicle.registrationNumber}
            </h2>
            <p className="text-xs text-slate-600 truncate">{vehicle.name}</p>
          </div>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {step === 'edit' ? (
          <form
            onSubmit={handleReviewStep}
            className="overflow-y-auto px-5 py-5 space-y-4"
            noValidate
          >
            <ModalOfflineNotice isOnline={isOnline} />

            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-slate-600">Last known reading</span>
              <span className="font-mono tabular-nums text-base font-bold text-slate-900">
                {vehicle.currentKm.toLocaleString('en-IN')} km
              </span>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="start-km-input">Starting Odometer (whole km)</Label>
              <Input
                id="start-km-input"
                type="number"
                inputMode="numeric"
                pattern="[0-9]*"
                step="1"
                min={vehicle.currentKm}
                value={startKmText}
                onChange={(e) => setStartKmText(e.target.value)}
                className="min-h-[52px] text-xl font-mono tabular-nums font-semibold"
              />
              {isValidWholeKm && gapKm > 0 && (
                <div
                  className={`mt-1.5 rounded-lg border px-3 py-2 text-xs ${
                    exceedsGapLimit
                      ? 'border-amber-300 bg-amber-50 text-amber-900'
                      : 'border-slate-200 bg-slate-50 text-slate-700'
                  }`}
                >
                  Unlogged distance before this trip:{' '}
                  <span className="font-mono tabular-nums font-semibold">
                    +{gapKm.toLocaleString('en-IN')} km
                  </span>
                  {exceedsGapLimit && ' (Exceeds confirmation limit and will be flagged for review)'}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="trip-purpose-input">Trip Purpose / Destination</Label>
              <Input
                id="trip-purpose-input"
                placeholder="e.g. Pune client visit or airport pickup"
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                className="min-h-[48px] text-base"
              />
            </div>

            {(exceedsGapLimit || requiresConfirmation) && (
              <label className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmLargeGap}
                  onChange={(e) => setConfirmLargeGap(e.target.checked)}
                  className="mt-0.5 h-5 w-5 rounded border-amber-400 shrink-0"
                />
                <span>
                  I confirm the odometer reading is{' '}
                  <strong className="font-mono tabular-nums">
                    {isValidWholeKm ? parsedKm.toLocaleString('en-IN') : startKmText} km
                  </strong>{' '}
                  and acknowledge the{' '}
                  <strong className="font-mono tabular-nums">
                    {gapKm.toLocaleString('en-IN')} km
                  </strong>{' '}
                  unlogged gap.
                </span>
              </label>
            )}

            <div className="pt-3 border-t border-slate-100 grid grid-cols-2 gap-3">
              <Button variant="outline" size="lg" onClick={onClose} disabled={isSubmitting}>
                Cancel
              </Button>
              <Button type="submit" size="lg" disabled={isSubmitting}>
                Review &amp; Confirm
              </Button>
            </div>
          </form>
        ) : (
          <div className="overflow-y-auto px-5 py-5 space-y-4">
            <ModalOfflineNotice isOnline={isOnline} />

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Confirm Before Saving</span>
              </div>
              <dl className="space-y-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-600">Vehicle</dt>
                  <dd className="font-mono font-semibold text-slate-900">
                    {vehicle.registrationNumber}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-600">Last known reading</dt>
                  <dd className="font-mono tabular-nums text-slate-700">
                    {vehicle.currentKm.toLocaleString('en-IN')} km
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-600">New starting reading</dt>
                  <dd className="font-mono tabular-nums text-lg font-bold text-slate-900">
                    {parsedKm.toLocaleString('en-IN')} km
                  </dd>
                </div>
                {gapKm > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-600">Unlogged gap</dt>
                    <dd className="font-mono tabular-nums font-semibold text-amber-800">
                      +{gapKm.toLocaleString('en-IN')} km
                    </dd>
                  </div>
                )}
                <div className="pt-2 border-t border-slate-200">
                  <dt className="text-slate-600 text-xs">Purpose / Destination</dt>
                  <dd className="mt-0.5 font-medium text-slate-900">{purpose.trim()}</dd>
                </div>
              </dl>
            </div>

            <div className="pt-2 grid grid-cols-2 gap-3">
              <Button
                variant="outline"
                size="lg"
                onClick={() => {
                  setError(null);
                  setStep('edit');
                }}
                disabled={isSubmitting}
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Edit</span>
              </Button>
              <Button size="lg" onClick={() => void handleConfirmSubmit()} disabled={isSubmitting}>
                {isSubmitting ? 'Saving...' : 'Confirm & Start'}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface EndTripModalProps {
  token: string;
  trip: TripItem;
  settings: FleetSettings;
  onClose: () => void;
  onEnded: (trip: TripItem) => void;
}

export function EndTripModal({
  token,
  trip,
  settings,
  onClose,
  onEnded,
}: EndTripModalProps) {
  const isOnline = useOnlineStatus();
  const [endKmText, setEndKmText] = useState(String(trip.startKm));
  const [confirmLargeDistance, setConfirmLargeDistance] = useState(false);
  const [requiresConfirmation, setRequiresConfirmation] = useState(false);
  const [confirmedAtActualEnd, setConfirmedAtActualEnd] = useState(
    trip.status !== 'AWAITING_READING'
  );
  const [step, setStep] = useState<'edit' | 'confirm'>('edit');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedEndKm = Number(endKmText);
  const isValidWholeKm =
    endKmText.trim() !== '' && Number.isInteger(parsedEndKm) && parsedEndKm >= 0;
  const distanceKm = isValidWholeKm ? parsedEndKm - trip.startKm : 0;
  const exceedsDistanceLimit = distanceKm > settings.confirmDistanceKm;

  useEffect(() => {
    if (!exceedsDistanceLimit) {
      setConfirmLargeDistance(false);
      setRequiresConfirmation(false);
    }
  }, [exceedsDistanceLimit]);

  const validateInputs = (): boolean => {
    setError(null);
    if (!isValidWholeKm) {
      setError('Enter the ending odometer reading as a whole number of kilometres.');
      return false;
    }
    if (parsedEndKm < trip.startKm) {
      setError(
        `Ending reading (${parsedEndKm.toLocaleString('en-IN')} km) cannot be lower than starting reading (${trip.startKm.toLocaleString('en-IN')} km).`
      );
      return false;
    }
    if ((exceedsDistanceLimit || requiresConfirmation) && !confirmLargeDistance) {
      setRequiresConfirmation(true);
      setError(
        `Trip distance of ${distanceKm.toLocaleString('en-IN')} km exceeds ${settings.confirmDistanceKm.toLocaleString('en-IN')} km. Tick the confirmation box to proceed.`
      );
      return false;
    }
    return true;
  };

  const handleReviewStep = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateInputs()) return;
    setStep('confirm');
  };

  const handleConfirmSubmit = async () => {
    if (isSubmitting) return;
    if (!validateInputs()) {
      setStep('edit');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiRequest<{ trip: TripItem }>(`/api/trips/${trip.id}/end`, {
        method: 'POST',
        token,
        body: {
          endKm: parsedEndKm,
          confirmLargeDistance,
          confirmedAtActualEnd:
            trip.status === 'AWAITING_READING' ? confirmedAtActualEnd : true,
        },
      });
      onEnded(res.trip);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CONFIRMATION_REQUIRED') {
        setRequiresConfirmation(true);
        setStep('edit');
      }
      setError(err instanceof ApiError ? err.message : 'Unable to end trip.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="end-trip-title"
      className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-slate-200 max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 id="end-trip-title" className="text-base font-semibold text-slate-900 truncate">
              End Trip · {trip.vehicleRegistration}
            </h2>
            <p className="text-xs text-slate-600 truncate">
              Started{' '}
              <span className="font-mono tabular-nums">
                {trip.startKm.toLocaleString('en-IN')} km
              </span>{' '}
              · {formatKolkataDateTime(trip.startTime)}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {step === 'edit' ? (
          <form
            onSubmit={handleReviewStep}
            className="overflow-y-auto px-5 py-5 space-y-4"
            noValidate
          >
            <ModalOfflineNotice isOnline={isOnline} />

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            <div className="rounded-lg bg-slate-50 border border-slate-200 px-4 py-3 text-xs text-slate-700 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Last known / starting reading</span>
                <span className="font-mono tabular-nums text-base font-bold text-slate-900">
                  {trip.startKm.toLocaleString('en-IN')} km
                </span>
              </div>
              <div>
                <span className="text-slate-500">Purpose:</span> {trip.purpose}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="end-km-input">Ending Odometer (whole km)</Label>
              <Input
                id="end-km-input"
                type="number"
                inputMode="numeric"
                pattern="[0-9]*"
                step="1"
                min={trip.startKm}
                value={endKmText}
                onChange={(e) => setEndKmText(e.target.value)}
                className="min-h-[52px] text-xl font-mono tabular-nums font-semibold"
              />
              {isValidWholeKm && parsedEndKm >= trip.startKm && (
                <div
                  className={`mt-1.5 rounded-lg border px-3 py-2 text-xs ${
                    exceedsDistanceLimit
                      ? 'border-amber-300 bg-amber-50 text-amber-900'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  }`}
                >
                  Calculated trip distance:{' '}
                  <span className="font-mono tabular-nums font-semibold">
                    {distanceKm.toLocaleString('en-IN')} km
                  </span>
                  {exceedsDistanceLimit &&
                    ' (Exceeds confirmation limit and will be flagged for review)'}
                </div>
              )}
            </div>

            {trip.status === 'AWAITING_READING' && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                <label className="flex items-start gap-3 text-sm text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmedAtActualEnd}
                    onChange={(e) => setConfirmedAtActualEnd(e.target.checked)}
                    className="mt-0.5 h-5 w-5 rounded border-slate-300 shrink-0"
                  />
                  <span>
                    This reading is from the actual end of my trip (if unchecked, the trip is
                    recorded as <strong>Estimated</strong>).
                  </span>
                </label>
              </div>
            )}

            {(exceedsDistanceLimit || requiresConfirmation) && (
              <label className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmLargeDistance}
                  onChange={(e) => setConfirmLargeDistance(e.target.checked)}
                  className="mt-0.5 h-5 w-5 rounded border-amber-400 shrink-0"
                />
                <span>
                  I confirm this trip covered{' '}
                  <strong className="font-mono tabular-nums">
                    {distanceKm.toLocaleString('en-IN')} km
                  </strong>{' '}
                  (ending at{' '}
                  <strong className="font-mono tabular-nums">
                    {isValidWholeKm ? parsedEndKm.toLocaleString('en-IN') : endKmText} km
                  </strong>
                  ).
                </span>
              </label>
            )}

            <div className="pt-3 border-t border-slate-100 grid grid-cols-2 gap-3">
              <Button variant="outline" size="lg" onClick={onClose} disabled={isSubmitting}>
                Cancel
              </Button>
              <Button type="submit" size="lg" disabled={isSubmitting}>
                Review &amp; Confirm
              </Button>
            </div>
          </form>
        ) : (
          <div className="overflow-y-auto px-5 py-5 space-y-4">
            <ModalOfflineNotice isOnline={isOnline} />

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Confirm Before Saving</span>
              </div>
              <dl className="space-y-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-600">Vehicle</dt>
                  <dd className="font-mono font-semibold text-slate-900">
                    {trip.vehicleRegistration}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-600">Starting reading</dt>
                  <dd className="font-mono tabular-nums text-slate-700">
                    {trip.startKm.toLocaleString('en-IN')} km
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-600">Ending reading</dt>
                  <dd className="font-mono tabular-nums text-lg font-bold text-slate-900">
                    {parsedEndKm.toLocaleString('en-IN')} km
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-600">Calculated distance</dt>
                  <dd className="font-mono tabular-nums font-bold text-emerald-700">
                    {distanceKm.toLocaleString('en-IN')} km
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-600">Recording status</dt>
                  <dd className="font-medium text-slate-900">
                    {trip.status === 'AWAITING_READING' && !confirmedAtActualEnd
                      ? 'Estimated'
                      : 'Confirmed'}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="pt-2 grid grid-cols-2 gap-3">
              <Button
                variant="outline"
                size="lg"
                onClick={() => {
                  setError(null);
                  setStep('edit');
                }}
                disabled={isSubmitting}
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Edit</span>
              </Button>
              <Button size="lg" onClick={() => void handleConfirmSubmit()} disabled={isSubmitting}>
                {isSubmitting ? 'Saving...' : 'Confirm & Save'}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface AwaitingReadingModalProps {
  token: string;
  trip: TripItem;
  onClose: () => void;
  onUpdated: (trip: TripItem) => void;
}

export function AwaitingReadingModal({
  token,
  trip,
  onClose,
  onUpdated,
}: AwaitingReadingModalProps) {
  const isOnline = useOnlineStatus();
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await apiRequest<{ trip: TripItem }>(
        `/api/trips/${trip.id}/awaiting-reading`,
        {
          method: 'POST',
          token,
          body: { reason: reason.trim() || undefined },
        }
      );
      onUpdated(res.trip);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update trip status.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="awaiting-reading-title"
      className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <h2 id="awaiting-reading-title" className="text-base font-semibold text-slate-900">
            I Don&apos;t Have the Reading
          </h2>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <ModalOfflineNotice isOnline={isOnline} />

        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex items-center justify-between text-xs">
          <span className="text-slate-600">Trip starting reading</span>
          <span className="font-mono tabular-nums font-semibold text-slate-900">
            {trip.startKm.toLocaleString('en-IN')} km
          </span>
        </div>

        <p className="text-sm text-slate-600">
          <strong>{trip.vehicleRegistration}</strong> will remain marked{' '}
          <strong>Awaiting Reading</strong> so nobody else starts an overlapping trip without
          checking the odometer, while you are free to start a trip on another vehicle.
        </p>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleConfirm} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="awaiting-reason">Note (optional)</Label>
            <Input
              id="awaiting-reason"
              placeholder="e.g. Parked in basement, will check tomorrow morning"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="min-h-[48px] text-base"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Button variant="outline" size="lg" onClick={onClose} disabled={isSubmitting}>
              Back
            </Button>
            <Button type="submit" size="lg" disabled={isSubmitting}>
              {isSubmitting ? 'Saving...' : 'Mark Awaiting'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface CancelTripModalProps {
  token: string;
  trip: TripItem;
  onClose: () => void;
  onCancelled: (trip: TripItem) => void;
}

export function CancelTripModal({
  token,
  trip,
  onClose,
  onCancelled,
}: CancelTripModalProps) {
  const isOnline = useOnlineStatus();
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCancelTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (reason.trim().length < 3) {
      setError('Provide a reason for cancelling this trip (at least 3 characters).');
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await apiRequest<{ trip: TripItem }>(`/api/trips/${trip.id}/cancel`, {
        method: 'POST',
        token,
        body: { reason: reason.trim() },
      });
      onCancelled(res.trip);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to cancel trip.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cancel-trip-title"
      className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2 text-red-700">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <h2 id="cancel-trip-title" className="text-base font-semibold text-slate-900">
              Cancel Trip · {trip.vehicleRegistration}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <ModalOfflineNotice isOnline={isOnline} />

        <p className="text-sm text-slate-600">
          Cancelling frees {trip.vehicleRegistration} immediately (started at{' '}
          <span className="font-mono tabular-nums font-medium">
            {trip.startKm.toLocaleString('en-IN')} km
          </span>
          ). Readings from cancelled trips do not count against future trips.
        </p>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleCancelTrip} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="cancel-reason-input">Cancellation Reason (required)</Label>
            <Input
              id="cancel-reason-input"
              placeholder="e.g. Started on wrong vehicle by mistake"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="min-h-[48px] text-base"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Button variant="outline" size="lg" onClick={onClose} disabled={isSubmitting}>
              Keep Trip
            </Button>
            <Button type="submit" variant="danger" size="lg" disabled={isSubmitting}>
              {isSubmitting ? 'Cancelling...' : 'Cancel Trip'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface TakeoverTripModalProps {
  token: string;
  vehicle: DriverVehicleItem;
  settings: FleetSettings;
  mode: 'takeover' | 'close_awaiting';
  onClose: () => void;
  onCompleted: (result: { closedTrip: TripItem; newTrip: TripItem }) => void;
}

export function TakeoverTripModal({
  token,
  vehicle,
  settings,
  mode,
  onClose,
  onCompleted,
}: TakeoverTripModalProps) {
  const isOnline = useOnlineStatus();
  const openTrip = vehicle.openTrip;
  const minKm = openTrip?.startKm ?? vehicle.currentKm;
  const [readingText, setReadingText] = useState(String(minKm));
  const [purpose, setPurpose] = useState('');
  const [photoPath, setPhotoPath] = useState<string | null>(null);
  const [confirmLargeDistance, setConfirmLargeDistance] = useState(false);
  const [requiresConfirmation, setRequiresConfirmation] = useState(false);
  const [step, setStep] = useState<'edit' | 'confirm'>('edit');
  const [clientRequestId] = useState(() => createClientRequestId());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!openTrip) return null;

  const parsedReading = Number(readingText);
  const isValidWholeKm =
    readingText.trim() !== '' && Number.isInteger(parsedReading) && parsedReading >= 0;
  const estimatedOldDistance = isValidWholeKm ? parsedReading - openTrip.startKm : 0;
  const exceedsDistanceLimit = estimatedOldDistance > settings.confirmDistanceKm;

  const validateInputs = (): boolean => {
    setError(null);
    if (!isValidWholeKm) {
      setError('Enter the current odometer reading as a whole number of kilometres.');
      return false;
    }
    if (parsedReading < openTrip.startKm) {
      setError(
        `Reading (${parsedReading.toLocaleString('en-IN')} km) is lower than the open trip's reading (${openTrip.startKm.toLocaleString('en-IN')} km). Please check the odometer; if an earlier entry is wrong, ask an admin to correct it.`
      );
      return false;
    }
    if (purpose.trim().length < 2) {
      setError('Enter the purpose or destination for your new trip.');
      return false;
    }
    if (!photoPath) {
      setError('Upload an odometer photo before continuing.');
      return false;
    }
    if ((exceedsDistanceLimit || requiresConfirmation) && !confirmLargeDistance) {
      setRequiresConfirmation(true);
      setError(
        `The previous trip distance (${estimatedOldDistance.toLocaleString('en-IN')} km) exceeds ${settings.confirmDistanceKm.toLocaleString('en-IN')} km. Tick the confirmation box to proceed.`
      );
      return false;
    }
    return true;
  };

  const handleReviewStep = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateInputs()) return;
    setStep('confirm');
  };

  const handleConfirmSubmit = async () => {
    if (isSubmitting) return;
    if (!validateInputs() || !photoPath) {
      setStep('edit');
      return;
    }

    setIsSubmitting(true);
    try {
      const endpoint =
        mode === 'close_awaiting'
          ? `/api/trips/${openTrip.id}/close-and-start`
          : `/api/trips/${openTrip.id}/takeover`;

      const res = await apiRequest<{ closedTrip: TripItem; newTrip: TripItem }>(endpoint, {
        method: 'POST',
        token,
        body: {
          readingKm: parsedReading,
          purpose: purpose.trim(),
          photoPath,
          confirmLargeDistance,
          clientRequestId,
        },
      });
      onCompleted(res);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CONFIRMATION_REQUIRED') {
        setRequiresConfirmation(true);
        setStep('edit');
      }
      setError(err instanceof ApiError ? err.message : 'Unable to complete vehicle handover.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="takeover-trip-title"
      className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-slate-200 max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 id="takeover-trip-title" className="text-base font-semibold text-slate-900 truncate">
              {mode === 'close_awaiting'
                ? `Close Awaiting Trip & Start New · ${vehicle.registrationNumber}`
                : `In Use: Take Over · ${vehicle.registrationNumber}`}
            </h2>
            <p className="text-xs text-slate-600 truncate">{vehicle.name}</p>
          </div>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {step === 'edit' ? (
          <form
            onSubmit={handleReviewStep}
            className="overflow-y-auto px-5 py-5 space-y-4"
            noValidate
          >
            <ModalOfflineNotice isOnline={isOnline} />

            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 space-y-1">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
                <span>
                  {mode === 'close_awaiting'
                    ? 'Your previous trip is Awaiting Reading and will close as Estimated.'
                    : 'Warning: this open trip may still be running.'}
                </span>
              </div>
              <div>
                Driver: <strong>{openTrip.driverName}</strong> · Last known / Open Start:{' '}
                <span className="font-mono tabular-nums font-semibold">
                  {openTrip.startKm.toLocaleString('en-IN')} km
                </span>
              </div>
              <div className="font-mono tabular-nums">
                Start time: {formatKolkataDateTime(openTrip.startTime)} · Purpose:{' '}
                {openTrip.purpose}
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="takeover-km-input">Current Odometer Reading (whole km)</Label>
              <Input
                id="takeover-km-input"
                type="number"
                inputMode="numeric"
                pattern="[0-9]*"
                step="1"
                min={openTrip.startKm}
                value={readingText}
                onChange={(e) => setReadingText(e.target.value)}
                className="min-h-[52px] text-xl font-mono tabular-nums font-semibold"
              />
              {isValidWholeKm && parsedReading >= openTrip.startKm && (
                <div className="text-xs text-slate-600 font-mono tabular-nums">
                  Previous trip closes at {estimatedOldDistance.toLocaleString('en-IN')} km
                  (Estimated). Your trip starts at {parsedReading.toLocaleString('en-IN')} km.
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="takeover-purpose-input">Your Trip Purpose / Destination</Label>
              <Input
                id="takeover-purpose-input"
                placeholder="e.g. Site visit or warehouse delivery"
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                className="min-h-[48px] text-base"
              />
            </div>

            <OdometerPhotoPicker
              token={token}
              label="Current Odometer Photo"
              required={true}
              value={photoPath}
              onChange={setPhotoPath}
            />

            {(exceedsDistanceLimit || requiresConfirmation) && (
              <label className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmLargeDistance}
                  onChange={(e) => setConfirmLargeDistance(e.target.checked)}
                  className="mt-0.5 h-5 w-5 rounded border-amber-400 shrink-0"
                />
                <span>
                  I confirm the odometer reading is{' '}
                  <strong className="font-mono tabular-nums">
                    {isValidWholeKm ? parsedReading.toLocaleString('en-IN') : readingText} km
                  </strong>{' '}
                  (previous trip distance:{' '}
                  <strong className="font-mono tabular-nums">
                    {estimatedOldDistance.toLocaleString('en-IN')} km
                  </strong>
                  ).
                </span>
              </label>
            )}

            <div className="pt-3 border-t border-slate-100 grid grid-cols-2 gap-3">
              <Button variant="outline" size="lg" onClick={onClose} disabled={isSubmitting}>
                Cancel
              </Button>
              <Button type="submit" size="lg" disabled={isSubmitting || !photoPath}>
                Review &amp; Confirm
              </Button>
            </div>
          </form>
        ) : (
          <div className="overflow-y-auto px-5 py-5 space-y-4">
            <ModalOfflineNotice isOnline={isOnline} />

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Confirm Handover Before Saving</span>
              </div>
              <dl className="space-y-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-600">Vehicle</dt>
                  <dd className="font-mono font-semibold text-slate-900">
                    {vehicle.registrationNumber}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-600">Previous open reading</dt>
                  <dd className="font-mono tabular-nums text-slate-700">
                    {openTrip.startKm.toLocaleString('en-IN')} km
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-600">Handover odometer</dt>
                  <dd className="font-mono tabular-nums text-lg font-bold text-slate-900">
                    {parsedReading.toLocaleString('en-IN')} km
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-600">Previous trip closes at</dt>
                  <dd className="font-mono tabular-nums font-semibold text-amber-800">
                    {estimatedOldDistance.toLocaleString('en-IN')} km (Estimated)
                  </dd>
                </div>
                <div className="pt-2 border-t border-slate-200">
                  <dt className="text-slate-600 text-xs">Your Trip Purpose</dt>
                  <dd className="mt-0.5 font-medium text-slate-900">{purpose.trim()}</dd>
                </div>
              </dl>
            </div>

            <div className="pt-2 grid grid-cols-2 gap-3">
              <Button
                variant="outline"
                size="lg"
                onClick={() => {
                  setError(null);
                  setStep('edit');
                }}
                disabled={isSubmitting}
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Edit</span>
              </Button>
              <Button size="lg" onClick={() => void handleConfirmSubmit()} disabled={isSubmitting}>
                {isSubmitting
                  ? 'Saving...'
                  : mode === 'close_awaiting'
                    ? 'Confirm & Start'
                    : 'Confirm Takeover'}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface DisputeEstimatedTripModalProps {
  token: string;
  trip: TripItem;
  onClose: () => void;
  onSubmitted: (req: CorrectionRequestItem) => void;
}

export function DisputeEstimatedTripModal({
  token,
  trip,
  onClose,
  onSubmitted,
}: DisputeEstimatedTripModalProps) {
  const isOnline = useOnlineStatus();
  const [requestedEndKmText, setRequestedEndKmText] = useState(
    String(trip.endKm ?? trip.startKm)
  );
  const [reason, setReason] = useState('');
  const [photoPath, setPhotoPath] = useState<string | null>(null);
  const [step, setStep] = useState<'edit' | 'confirm'>('edit');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedEndKm = Number(requestedEndKmText);
  const isValidWholeKm =
    requestedEndKmText.trim() !== '' && Number.isInteger(parsedEndKm) && parsedEndKm >= 0;

  const validateInputs = (): boolean => {
    setError(null);
    if (!isValidWholeKm) {
      setError('Enter your ending odometer reading as a whole number of kilometres.');
      return false;
    }
    if (parsedEndKm < trip.startKm) {
      setError(
        `Ending KM (${parsedEndKm.toLocaleString('en-IN')}) cannot be lower than your starting KM (${trip.startKm.toLocaleString('en-IN')}).`
      );
      return false;
    }
    if (trip.endKm !== null && parsedEndKm > trip.endKm) {
      setError(
        `Ending KM (${parsedEndKm.toLocaleString('en-IN')}) cannot exceed the closing reading (${trip.endKm.toLocaleString('en-IN')} km).`
      );
      return false;
    }
    if (reason.trim().length < 3 && !photoPath) {
      setError('Provide a reason (at least 3 characters) or attach an odometer photo.');
      return false;
    }
    return true;
  };

  const handleReviewStep = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateInputs()) return;
    setStep('confirm');
  };

  const handleConfirmSubmit = async () => {
    if (isSubmitting) return;
    if (!validateInputs()) {
      setStep('edit');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiRequest<{ correctionRequest: CorrectionRequestItem }>(
        `/api/trips/${trip.id}/correction-requests`,
        {
          method: 'POST',
          token,
          body: {
            requestedEndKm: parsedEndKm,
            reason: reason.trim() || undefined,
            photoPath: photoPath ?? undefined,
          },
        }
      );
      onSubmitted(res.correctionRequest);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to submit correction request.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="dispute-trip-title"
      className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-slate-200 max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h2 id="dispute-trip-title" className="text-base font-semibold text-slate-900">
              Report Actual Reading · {trip.vehicleRegistration}
            </h2>
            <p className="text-xs text-slate-600 font-mono tabular-nums">
              Allowed range: {trip.startKm.toLocaleString('en-IN')} –{' '}
              {trip.endKm?.toLocaleString('en-IN') ?? '—'} km
            </p>
          </div>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {step === 'edit' ? (
          <form
            onSubmit={handleReviewStep}
            className="overflow-y-auto px-5 py-5 space-y-4"
            noValidate
          >
            <ModalOfflineNotice isOnline={isOnline} />

            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">Trip Start KM</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {trip.startKm.toLocaleString('en-IN')} km
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">Estimated Closing Reading</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {trip.endKm?.toLocaleString('en-IN') ?? '—'} km
                </span>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="correction-end-km">Actual Ending Odometer (whole km)</Label>
              <Input
                id="correction-end-km"
                type="number"
                inputMode="numeric"
                pattern="[0-9]*"
                step="1"
                min={trip.startKm}
                max={trip.endKm ?? undefined}
                value={requestedEndKmText}
                onChange={(e) => setRequestedEndKmText(e.target.value)}
                className="min-h-[52px] text-xl font-mono tabular-nums font-semibold"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="correction-reason">
                Reason {photoPath ? '(optional with photo)' : '(required unless attaching photo)'}
              </Label>
              <Input
                id="correction-reason"
                placeholder="e.g. Parked at 25,100 km; vehicle moved 50 km before next trip"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="min-h-[48px] text-base"
              />
            </div>

            <OdometerPhotoPicker
              token={token}
              label="Supporting Odometer Photo"
              required={false}
              value={photoPath}
              onChange={setPhotoPath}
            />

            <div className="pt-3 border-t border-slate-100 grid grid-cols-2 gap-3">
              <Button variant="outline" size="lg" onClick={onClose} disabled={isSubmitting}>
                Cancel
              </Button>
              <Button type="submit" size="lg" disabled={isSubmitting}>
                Review &amp; Confirm
              </Button>
            </div>
          </form>
        ) : (
          <div className="overflow-y-auto px-5 py-5 space-y-4">
            <ModalOfflineNotice isOnline={isOnline} />

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Confirm Correction Request</span>
              </div>
              <dl className="space-y-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-600">Current closing reading</dt>
                  <dd className="font-mono tabular-nums text-slate-700">
                    {trip.endKm?.toLocaleString('en-IN') ?? '—'} km
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-600">Requested ending reading</dt>
                  <dd className="font-mono tabular-nums text-lg font-bold text-slate-900">
                    {parsedEndKm.toLocaleString('en-IN')} km
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-slate-600">Updated distance</dt>
                  <dd className="font-mono tabular-nums font-semibold text-slate-900">
                    {(parsedEndKm - trip.startKm).toLocaleString('en-IN')} km
                  </dd>
                </div>
                {reason.trim() && (
                  <div className="pt-2 border-t border-slate-200">
                    <dt className="text-slate-600 text-xs">Reason</dt>
                    <dd className="mt-0.5 text-slate-900">{reason.trim()}</dd>
                  </div>
                )}
              </dl>
            </div>

            <div className="pt-2 grid grid-cols-2 gap-3">
              <Button
                variant="outline"
                size="lg"
                onClick={() => {
                  setError(null);
                  setStep('edit');
                }}
                disabled={isSubmitting}
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Edit</span>
              </Button>
              <Button size="lg" onClick={() => void handleConfirmSubmit()} disabled={isSubmitting}>
                {isSubmitting ? 'Submitting...' : 'Submit Request'}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

