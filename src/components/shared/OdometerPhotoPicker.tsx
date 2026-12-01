import { useState } from 'react';
import { Camera, CheckCircle2, Loader2, Trash2 } from 'lucide-react';
import { ApiError, uploadCompressedOdometerPhoto } from '../../lib/api';
import { compressOdometerPhoto } from '../../lib/imageCompression';

interface OdometerPhotoPickerProps {
  token: string;
  label?: string;
  required?: boolean;
  value: string | null;
  onChange: (photoPath: string | null) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function OdometerPhotoPicker({
  token,
  label = 'Odometer Photo',
  required = false,
  value,
  onChange,
}: OdometerPhotoPickerProps) {
  const [isUploading, setIsUploading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [sizeInfo, setSizeInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    setIsUploading(true);
    try {
      const compressed = await compressOdometerPhoto(file);
      const uploadedPath = await uploadCompressedOdometerPhoto(
        token,
        compressed.blob,
        compressed.contentType
      );
      setPreviewUrl(compressed.previewDataUrl);
      setSizeInfo(
        `${formatBytes(compressed.originalBytes)} → ${formatBytes(compressed.compressedBytes)} (${compressed.width}×${compressed.height})`
      );
      onChange(uploadedPath);
    } catch (err) {
      onChange(null);
      setPreviewUrl(null);
      setSizeInfo(null);
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to compress and upload odometer photo.'
      );
    } finally {
      setIsUploading(false);
    }
  };

  const handleClear = () => {
    onChange(null);
    setPreviewUrl(null);
    setSizeInfo(null);
    setError(null);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-slate-800">
          {label} {required ? <span className="text-red-600">*</span> : '(optional)'}
        </span>
        {value && (
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-red-700 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Remove</span>
          </button>
        )}
      </div>

      {previewUrl && value ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 flex items-center gap-3">
          <img
            src={previewUrl}
            alt="Compressed odometer preview"
            className="w-16 h-16 rounded object-cover border border-slate-200 shrink-0"
          />
          <div className="min-w-0 flex-1 space-y-0.5 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-emerald-800">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Photo compressed &amp; uploaded privately</span>
            </div>
            {sizeInfo && <div className="font-mono text-slate-600">{sizeInfo}</div>}
          </div>
        </div>
      ) : (
        <label className="min-h-[52px] rounded-lg border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 px-4 py-3 flex items-center justify-center gap-2.5 text-sm font-medium text-slate-800 cursor-pointer transition-colors">
          {isUploading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin text-slate-700" />
              <span>Compressing &amp; uploading photo...</span>
            </>
          ) : (
            <>
              <Camera className="w-4 h-4 text-slate-700" />
              <span>Take or Choose Odometer Photo</span>
            </>
          )}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,image/*"
            capture="environment"
            disabled={isUploading}
            onChange={handleFileSelected}
            className="sr-only"
          />
        </label>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
        >
          {error}
        </div>
      )}
    </div>
  );
}
