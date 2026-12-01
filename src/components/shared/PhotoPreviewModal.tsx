import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { ApiError, fetchAuthorizedPhotoObjectUrl } from '../../lib/api';
import { Button } from '../ui/button';

interface PhotoPreviewModalProps {
  token: string;
  apiPath: string;
  title: string;
  subtitle?: string;
  onClose: () => void;
}

export function PhotoPreviewModal({
  token,
  apiPath,
  title,
  subtitle,
  onClose,
}: PhotoPreviewModalProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let activeUrl: string | null = null;
    let cancelled = false;

    async function load() {
      setIsLoading(true);
      setError(null);
      try {
        const url = await fetchAuthorizedPhotoObjectUrl(token, apiPath);
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        activeUrl = url;
        setObjectUrl(url);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Unable to load odometer photo.');
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
      if (activeUrl) {
        URL.revokeObjectURL(activeUrl);
      }
    };
  }, [token, apiPath]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="photo-preview-title"
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-slate-200 p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="photo-preview-title" className="text-base font-semibold text-slate-900">
              {title}
            </h2>
            {subtitle && <p className="text-xs text-slate-600">{subtitle}</p>}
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

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex items-center justify-center min-h-[220px]">
          {isLoading ? (
            <span className="text-sm text-slate-500">Loading private odometer photo...</span>
          ) : error ? (
            <span className="text-sm text-red-700">{error}</span>
          ) : objectUrl ? (
            <img
              src={objectUrl}
              alt={title}
              className="max-h-[60vh] w-auto rounded-lg object-contain"
            />
          ) : null}
        </div>

        <div className="flex justify-end">
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
