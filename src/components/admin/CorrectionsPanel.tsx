import { useCallback, useEffect, useState } from 'react';
import { Camera, CheckCircle2, X, XCircle } from 'lucide-react';
import {
  ApiError,
  apiRequest,
  type CorrectionRequestItem,
  type CorrectionStatus,
} from '../../lib/api';
import { formatKolkataDateTime } from '../../lib/dateTime';
import { PhotoPreviewModal } from '../shared/PhotoPreviewModal';
import { Button } from '../ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Input } from '../ui/input';
import { Label } from '../ui/label';

interface CorrectionsPanelProps {
  token: string;
}

const STATUS_OPTIONS: Array<{ value: 'ALL' | CorrectionStatus; label: string }> = [
  { value: 'PENDING', label: 'Pending' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'ALL', label: 'All' },
];

interface ReviewModalState {
  item: CorrectionRequestItem;
  decision: 'APPROVED' | 'REJECTED';
}

export function CorrectionsPanel({ token }: CorrectionsPanelProps) {
  const [requests, setRequests] = useState<CorrectionRequestItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<'ALL' | CorrectionStatus>('PENDING');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reviewModal, setReviewModal] = useState<ReviewModalState | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [isReviewing, setIsReviewing] = useState(false);
  const [photoRequest, setPhotoRequest] = useState<CorrectionRequestItem | null>(null);

  const loadRequests = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ correctionRequests: CorrectionRequestItem[] }>(
        `/api/admin/correction-requests?status=${statusFilter}`,
        { token }
      );
      setRequests(res.correctionRequests);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load correction requests.');
    } finally {
      setIsLoading(false);
    }
  }, [token, statusFilter]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  const handleConfirmReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewModal || isReviewing) return;
    setIsReviewing(true);
    setReviewError(null);
    try {
      await apiRequest(`/api/admin/correction-requests/${reviewModal.item.id}/review`, {
        method: 'POST',
        token,
        body: {
          decision: reviewModal.decision,
          reviewNote: reviewNote.trim() || undefined,
        },
      });
      setReviewModal(null);
      setReviewNote('');
      await loadRequests();
    } catch (err) {
      setReviewError(
        err instanceof ApiError ? err.message : 'Unable to process correction decision.'
      );
    } finally {
      setIsReviewing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Correction Requests</h1>
        <p className="mt-1 text-sm text-slate-600">
          Review driver disputes for Estimated closures. Approved changes preserve the next
          trip&apos;s starting reading and record any difference as unassigned distance.
        </p>
      </div>

      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
        {STATUS_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => setStatusFilter(opt.value)}
            className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              statusFilter === opt.value
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Submitted Disputes</CardTitle>
          <CardDescription>
            Every approval or rejection updates the trip transactionally and logs to the audit
            trail.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-6 text-sm text-slate-500">Loading correction requests...</div>
          ) : requests.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-600">
              No correction requests match the selected filter.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {requests.map((req) => {
                const potentialUnassigned =
                  req.tripNextStartKm !== null && req.requestedEndKm !== null
                    ? Math.max(0, req.tripNextStartKm - req.requestedEndKm)
                    : 0;
                return (
                  <div key={req.id} className="p-4 sm:px-6 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-slate-900">
                          <span className="font-mono">{req.vehicleRegistration}</span> · Trip #
                          {req.tripId} · {req.requestedByName}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-slate-700">
                          <span>Start: {req.tripStartKm.toLocaleString('en-IN')} km</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            Estimated end:{' '}
                            {req.tripEndKm !== null ? req.tripEndKm.toLocaleString('en-IN') : '—'}{' '}
                            km
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-slate-900">
                            Requested end:{' '}
                            {req.requestedEndKm !== null
                              ? req.requestedEndKm.toLocaleString('en-IN')
                              : '—'}{' '}
                            km
                          </span>
                          {req.tripNextStartKm !== null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-slate-600">
                                Next trip start: {req.tripNextStartKm.toLocaleString('en-IN')} km
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="text-xs font-mono tabular-nums text-slate-500 sm:text-right">
                        <div
                          className={`font-sans font-semibold ${
                            req.status === 'PENDING'
                              ? 'text-amber-700'
                              : req.status === 'APPROVED'
                                ? 'text-emerald-700'
                                : 'text-red-700'
                          }`}
                        >
                          {req.status}
                        </div>
                        <div>{formatKolkataDateTime(req.createdAt)}</div>
                      </div>
                    </div>

                    <div className="text-sm text-slate-700">Reason: {req.reason}</div>

                    {potentialUnassigned > 0 && req.status === 'PENDING' && (
                      <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                        Approving sets{' '}
                        <span className="font-mono tabular-nums font-semibold">
                          +{potentialUnassigned.toLocaleString('en-IN')} km
                        </span>{' '}
                        as unassigned distance before the next driver&apos;s trip (starting at{' '}
                        <span className="font-mono tabular-nums">
                          {req.tripNextStartKm?.toLocaleString('en-IN')} km
                        </span>
                        ).
                      </div>
                    )}

                    {req.reviewedByName && (
                      <div className="text-xs text-slate-600">
                        Reviewed by {req.reviewedByName}
                        {req.reviewedAt ? ` · ${formatKolkataDateTime(req.reviewedAt)}` : ''}
                        {req.reviewNote ? ` · Note: ${req.reviewNote}` : ''}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                      {req.photoPath && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setPhotoRequest(req)}
                        >
                          <Camera className="w-3.5 h-3.5" />
                          <span>View Supporting Photo</span>
                        </Button>
                      )}
                      {req.status === 'PENDING' && (
                        <>
                          <Button
                            size="sm"
                            onClick={() => {
                              setReviewNote('');
                              setReviewError(null);
                              setReviewModal({ item: req, decision: 'APPROVED' });
                            }}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Approve</span>
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="text-red-700"
                            onClick={() => {
                              setReviewNote('');
                              setReviewError(null);
                              setReviewModal({ item: req, decision: 'REJECTED' });
                            }}
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {reviewModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="review-correction-title"
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="review-correction-title" className="text-base font-semibold text-slate-900">
                  {reviewModal.decision === 'APPROVED'
                    ? 'Approve Correction Request'
                    : 'Reject Correction Request'}
                </h2>
                <p className="text-xs text-slate-600 font-mono">
                  {reviewModal.item.vehicleRegistration} · Trip #{reviewModal.item.tripId}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setReviewModal(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {reviewError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
              >
                {reviewError}
              </div>
            )}

            <form onSubmit={handleConfirmReview} className="space-y-4">
              {reviewModal.decision === 'APPROVED' &&
                reviewModal.item.requestedEndKm !== null && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1 font-mono tabular-nums text-slate-700">
                    <div>
                      Trip #{reviewModal.item.tripId} End:{' '}
                      {reviewModal.item.tripEndKm?.toLocaleString('en-IN') ?? '—'} →{' '}
                      <strong className="text-slate-900">
                        {reviewModal.item.requestedEndKm.toLocaleString('en-IN')} km
                      </strong>
                    </div>
                    <div>
                      Recalculated Distance:{' '}
                      <strong className="text-slate-900">
                        {(
                          reviewModal.item.requestedEndKm - reviewModal.item.tripStartKm
                        ).toLocaleString('en-IN')}{' '}
                        km
                      </strong>{' '}
                      · Removes Estimated flag
                    </div>
                    {reviewModal.item.tripNextStartKm !== null && (
                      <div>
                        Unassigned Distance:{' '}
                        <strong className="text-amber-800">
                          +
                          {Math.max(
                            0,
                            reviewModal.item.tripNextStartKm - reviewModal.item.requestedEndKm
                          ).toLocaleString('en-IN')}{' '}
                          km
                        </strong>{' '}
                        (Next trip still starts at{' '}
                        {reviewModal.item.tripNextStartKm.toLocaleString('en-IN')} km)
                      </div>
                    )}
                  </div>
                )}

              <div className="space-y-1.5">
                <Label htmlFor="review-note">Admin Note</Label>
                <Input
                  id="review-note"
                  placeholder="e.g. Verified odometer photo matches 25,100 km"
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                />
              </div>

              <div className="flex justify-end gap-3">
                <Button
                  variant="outline"
                  onClick={() => setReviewModal(null)}
                  disabled={isReviewing}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant={reviewModal.decision === 'REJECTED' ? 'danger' : 'primary'}
                  disabled={isReviewing}
                >
                  {isReviewing
                    ? 'Saving...'
                    : reviewModal.decision === 'APPROVED'
                      ? 'Confirm Approval'
                      : 'Confirm Rejection'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {photoRequest && (
        <PhotoPreviewModal
          token={token}
          apiPath={`/api/correction-requests/${photoRequest.id}/photo`}
          title={`Supporting Photo · ${photoRequest.vehicleRegistration}`}
          subtitle={`Correction Request #${photoRequest.id} · ${photoRequest.requestedByName}`}
          onClose={() => setPhotoRequest(null)}
        />
      )}
    </div>
  );
}
