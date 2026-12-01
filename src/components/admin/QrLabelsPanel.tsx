import { useCallback, useEffect, useState } from 'react';
import { CheckSquare, Printer, RefreshCw, Search, Square } from 'lucide-react';
import QRCode from 'qrcode';
import { ApiError, apiRequest, type VehicleItem } from '../../lib/api';
import { Button } from '../ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Input } from '../ui/input';

interface QrLabelsPanelProps {
  token: string;
}

export function QrLabelsPanel({ token }: QrLabelsPanelProps) {
  const [vehicles, setVehicles] = useState<VehicleItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [qrImages, setQrImages] = useState<Record<number, string>>({});
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [layoutMode, setLayoutMode] = useState<'standard' | 'compact'>('standard');
  const [isLoading, setIsLoading] = useState(true);
  const [regenBusyId, setRegenBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadVehicles = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const status = showInactive ? 'all' : 'active';
      const res = await apiRequest<{ vehicles: VehicleItem[] }>(
        `/api/admin/vehicles?status=${status}`,
        { token }
      );
      setVehicles(res.vehicles);
      setSelectedIds((prev) => {
        if (prev.size === 0) {
          return new Set(res.vehicles.map((v) => v.id));
        }
        const validIds = new Set(res.vehicles.map((v) => v.id));
        return new Set([...prev].filter((id) => validIds.has(id)));
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load vehicles for QR labels.');
    } finally {
      setIsLoading(false);
    }
  }, [token, showInactive]);

  useEffect(() => {
    void loadVehicles();
  }, [loadVehicles]);

  useEffect(() => {
    let cancelled = false;
    async function generateAllQrs() {
      const entries = await Promise.all(
        vehicles.map(async (v) => {
          const url = `${window.location.origin}/v/${encodeURIComponent(v.qrCode)}`;
          const dataUrl = await QRCode.toDataURL(url, {
            width: 320,
            margin: 2,
            color: { dark: '#0f172a', light: '#ffffff' },
          });
          return [v.id, dataUrl] as const;
        })
      );
      if (!cancelled) {
        setQrImages(Object.fromEntries(entries));
      }
    }
    if (vehicles.length > 0) {
      void generateAllQrs();
    } else {
      setQrImages({});
    }
    return () => {
      cancelled = true;
    };
  }, [vehicles]);

  const filteredVehicles = vehicles.filter((v) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      v.registrationNumber.toLowerCase().includes(q) ||
      v.name.toLowerCase().includes(q) ||
      v.qrCode.toLowerCase().includes(q) ||
      v.brand.toLowerCase().includes(q) ||
      v.model.toLowerCase().includes(q)
    );
  });

  const selectedVehicles = filteredVehicles.filter((v) => selectedIds.has(v.id));

  const toggleVehicle = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedIds(new Set(filteredVehicles.map((v) => v.id)));
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
  };

  const handleRegenerateCode = async (vehicle: VehicleItem) => {
    setRegenBusyId(vehicle.id);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ vehicle: VehicleItem }>(
        `/api/admin/vehicles/${vehicle.id}/regenerate-qr`,
        {
          method: 'POST',
          token,
          body: { reason: 'Admin regenerated QR label code' },
        }
      );
      setVehicles((prev) => prev.map((v) => (v.id === vehicle.id ? res.vehicle : v)));
      setNotice(
        `Generated a new random QR code (${res.vehicle.qrCode}) for ${vehicle.registrationNumber}. Print and replace the old dashboard sticker.`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to regenerate QR code.');
    } finally {
      setRegenBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 print:hidden">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Print QR Labels</h1>
          <p className="mt-1 text-sm text-slate-600">
            Each vehicle has a unique random code. Scanning a sticker opens that vehicle after login
            and offers Start, Continue, or Take Over.
          </p>
        </div>

        <Button
          size="lg"
          disabled={selectedVehicles.length === 0}
          onClick={() => window.print()}
        >
          <Printer className="w-4 h-4" />
          <span>Print {selectedVehicles.length} Label{selectedVehicles.length === 1 ? '' : 's'}</span>
        </Button>
      </div>

      <Card className="print:hidden">
        <CardHeader>
          <CardTitle className="text-base">Select Vehicles &amp; Label Layout</CardTitle>
          <CardDescription>
            Filter vehicles to include on the printed sheet, or regenerate a vehicle&apos;s random
            code if a label is damaged.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col md:flex-row gap-3 md:items-center md:justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                aria-label="Filter vehicles for QR labels"
                placeholder="Search plate, vehicle name, or QR code..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-10"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={selectAllVisible}>
                <CheckSquare className="w-4 h-4" />
                <span>Select All</span>
              </Button>
              <Button variant="outline" size="sm" onClick={clearSelection}>
                <Square className="w-4 h-4" />
                <span>Clear</span>
              </Button>
              <Button
                variant={showInactive ? 'secondary' : 'outline'}
                size="sm"
                onClick={() => setShowInactive((prev) => !prev)}
              >
                {showInactive ? 'Showing Active + Inactive' : 'Active Only'}
              </Button>
              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setLayoutMode('standard')}
                  className={`min-h-[34px] px-3 text-xs font-medium rounded-md cursor-pointer ${
                    layoutMode === 'standard'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  Standard (2/row)
                </button>
                <button
                  type="button"
                  onClick={() => setLayoutMode('compact')}
                  className={`min-h-[34px] px-3 text-xs font-medium rounded-md cursor-pointer ${
                    layoutMode === 'compact'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  Compact (3/row)
                </button>
              </div>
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

          {notice && (
            <div
              role="status"
              className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800"
            >
              {notice}
            </div>
          )}

          {!isLoading && filteredVehicles.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {filteredVehicles.map((v) => {
                const checked = selectedIds.has(v.id);
                return (
                  <div
                    key={v.id}
                    className={`rounded-lg border px-3 py-2.5 flex items-center justify-between gap-2 ${
                      checked ? 'border-slate-900 bg-slate-50' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <label className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleVehicle(v.id)}
                        className="h-4 w-4 rounded border-slate-300 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="font-mono text-sm font-semibold text-slate-900 truncate">
                          {v.registrationNumber}
                        </div>
                        <div className="text-xs text-slate-600 truncate">
                          {v.name} · <span className="font-mono">{v.qrCode}</span>
                        </div>
                      </div>
                    </label>

                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={regenBusyId === v.id}
                      onClick={() => void handleRegenerateCode(v)}
                      title="Generate a fresh random QR code"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${regenBusyId === v.id ? 'animate-spin' : ''}`}
                      />
                      <span className="sr-only">Regenerate QR code for {v.registrationNumber}</span>
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {isLoading ? (
        <div className="p-8 text-sm text-slate-500">Generating QR labels...</div>
      ) : selectedVehicles.length === 0 ? (
        <Card className="print:hidden">
          <CardContent className="py-10 text-center text-sm text-slate-600">
            Select at least one vehicle above to preview and print its QR label.
          </CardContent>
        </Card>
      ) : (
        <div
          className={`grid gap-4 print:gap-4 ${
            layoutMode === 'compact'
              ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 print:grid-cols-3'
              : 'grid-cols-1 sm:grid-cols-2 print:grid-cols-2'
          }`}
        >
          {selectedVehicles.map((v) => {
            const qrUrl = `${window.location.origin}/v/${v.qrCode}`;
            return (
              <div
                key={v.id}
                className="break-inside-avoid rounded-xl border-2 border-slate-900 bg-white p-5 flex flex-col items-center text-center space-y-2.5 print:rounded-lg print:p-4"
              >
                <div className="w-full flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-200 pb-2">
                  <span>FleetKM Vehicle Pass</span>
                  <span className="font-mono text-slate-700">{v.fuelType}</span>
                </div>

                <div className="pt-1">
                  <div className="font-mono text-xl font-bold tracking-tight text-slate-900">
                    {v.registrationNumber}
                  </div>
                  <div className="text-sm font-medium text-slate-700">
                    {v.name} · {v.brand} {v.model}
                  </div>
                </div>

                {qrImages[v.id] ? (
                  <img
                    src={qrImages[v.id]}
                    alt={`QR label for ${v.registrationNumber}`}
                    className={`${
                      layoutMode === 'compact' ? 'w-36 h-36' : 'w-44 h-44'
                    } rounded-lg border border-slate-200 bg-white p-1.5`}
                  />
                ) : (
                  <div className="w-44 h-44 flex items-center justify-center text-xs text-slate-400">
                    Preparing QR...
                  </div>
                )}

                <div className="text-xs font-medium text-slate-800">
                  Scan to Start, Continue, or Take Over Trip
                </div>
                <div className="text-[11px] font-mono text-slate-500 break-all">{qrUrl}</div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
