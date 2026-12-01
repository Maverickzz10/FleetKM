import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Pencil, Plus, Power, Printer, QrCode, RefreshCw, Search, X } from 'lucide-react';
import QRCode from 'qrcode';
import { FUEL_TYPES, VEHICLE_TYPES } from '../../db/schema';
import { ApiError, apiRequest, type VehicleItem } from '../../lib/api';
import {
  vehicleFormSchema,
  type VehicleFormValues,
} from '../../shared/schemas/vehicle';
import { Button } from '../ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Input } from '../ui/input';
import { Label } from '../ui/label';

interface VehiclesPanelProps {
  token: string;
  onOpenQrLabels?: () => void;
}

export function VehiclesPanel({ token, onOpenQrLabels }: VehiclesPanelProps) {
  const [vehicles, setVehicles] = useState<VehicleItem[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingVehicle, setEditingVehicle] = useState<VehicleItem | null>(null);
  const [editReason, setEditReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [statusTarget, setStatusTarget] = useState<VehicleItem | null>(null);
  const [statusReason, setStatusReason] = useState('');
  const [statusBusy, setStatusBusy] = useState(false);

  const [qrTarget, setQrTarget] = useState<VehicleItem | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrRegenBusy, setQrRegenBusy] = useState(false);

  const form = useForm<VehicleFormValues>({
    resolver: zodResolver(vehicleFormSchema),
    defaultValues: {
      registrationNumber: '',
      name: '',
      brand: '',
      model: '',
      vehicleType: 'Car',
      fuelType: 'Petrol',
      currentKm: 0,
      reserveCapacityLitres: '',
      insuranceExpiry: '',
      pucExpiry: '',
      roadTaxExpiry: '',
      permitExpiry: '',
      fitnessExpiry: '',
      nextServiceKm: '',
      nextServiceDate: '',
    },
  });

  const loadVehicles = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      params.set('status', statusFilter);
      const res = await apiRequest<{ vehicles: VehicleItem[] }>(
        `/api/admin/vehicles?${params.toString()}`,
        { token }
      );
      setVehicles(res.vehicles);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load vehicles.');
    } finally {
      setIsLoading(false);
    }
  }, [token, search, statusFilter]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void loadVehicles();
    }, 150);
    return () => window.clearTimeout(handle);
  }, [loadVehicles]);

  useEffect(() => {
    let cancelled = false;
    async function buildQr() {
      if (!qrTarget) {
        setQrDataUrl(null);
        return;
      }
      const deepLinkUrl = `${window.location.origin}/v/${encodeURIComponent(qrTarget.qrCode)}`;
      const dataUrl = await QRCode.toDataURL(deepLinkUrl, {
        width: 280,
        margin: 2,
        color: {
          dark: '#0f172a',
          light: '#ffffff',
        },
      });
      if (!cancelled) {
        setQrDataUrl(dataUrl);
      }
    }
    void buildQr();
    return () => {
      cancelled = true;
    };
  }, [qrTarget]);

  const handleRegenerateQr = async (vehicle: VehicleItem) => {
    setQrRegenBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ vehicle: VehicleItem }>(
        `/api/admin/vehicles/${vehicle.id}/regenerate-qr`,
        {
          method: 'POST',
          token,
          body: { reason: 'Admin regenerated QR code from Vehicles screen' },
        }
      );
      setQrTarget(res.vehicle);
      setVehicles((prev) => prev.map((v) => (v.id === vehicle.id ? res.vehicle : v)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to regenerate QR code.');
    } finally {
      setQrRegenBusy(false);
    }
  };

  const openCreate = () => {
    setEditingVehicle(null);
    setEditReason('');
    setFormError(null);
    form.reset({
      registrationNumber: '',
      name: '',
      brand: '',
      model: '',
      vehicleType: 'Car',
      fuelType: 'Petrol',
      currentKm: 0,
      reserveCapacityLitres: '',
      insuranceExpiry: '',
      pucExpiry: '',
      roadTaxExpiry: '',
      permitExpiry: '',
      fitnessExpiry: '',
      nextServiceKm: '',
      nextServiceDate: '',
    });
    setModalMode('create');
  };

  const openEdit = (v: VehicleItem) => {
    setEditingVehicle(v);
    setEditReason('');
    setFormError(null);
    form.reset({
      registrationNumber: v.registrationNumber,
      name: v.name,
      brand: v.brand,
      model: v.model,
      vehicleType: (VEHICLE_TYPES.includes(v.vehicleType as (typeof VEHICLE_TYPES)[number])
        ? v.vehicleType
        : 'Other') as (typeof VEHICLE_TYPES)[number],
      fuelType: (FUEL_TYPES.includes(v.fuelType as (typeof FUEL_TYPES)[number])
        ? v.fuelType
        : 'Petrol') as (typeof FUEL_TYPES)[number],
      currentKm: v.currentKm,
      reserveCapacityLitres: v.reserveCapacityLitres ?? '',
      insuranceExpiry: v.insuranceExpiry ?? '',
      pucExpiry: v.pucExpiry ?? '',
      roadTaxExpiry: v.roadTaxExpiry ?? '',
      permitExpiry: v.permitExpiry ?? '',
      fitnessExpiry: v.fitnessExpiry ?? '',
      nextServiceKm: v.nextServiceKm ?? '',
      nextServiceDate: v.nextServiceDate ?? '',
    });
    setModalMode('edit');
  };

  const handleSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      if (modalMode === 'create') {
        await apiRequest('/api/admin/vehicles', {
          method: 'POST',
          token,
          body: values,
        });
      } else if (modalMode === 'edit' && editingVehicle) {
        await apiRequest(`/api/admin/vehicles/${editingVehicle.id}`, {
          method: 'PATCH',
          token,
          body: {
            ...values,
            reason: editReason.trim() || undefined,
          },
        });
      }
      setModalMode(null);
      await loadVehicles();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Unable to save vehicle.');
    }
  });

  const handleToggleStatus = async () => {
    if (!statusTarget) return;
    setStatusBusy(true);
    setError(null);
    try {
      await apiRequest(`/api/admin/vehicles/${statusTarget.id}/status`, {
        method: 'POST',
        token,
        body: {
          isActive: !statusTarget.isActive,
          reason: statusReason.trim() || undefined,
        },
      });
      setStatusTarget(null);
      setStatusReason('');
      await loadVehicles();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update vehicle status.');
    } finally {
      setStatusBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Vehicles</h1>
          <p className="mt-1 text-sm text-slate-600">
            Manage fleet vehicles, odometer baselines, expiry dates, and service reminders.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {onOpenQrLabels && (
            <Button variant="outline" onClick={onOpenQrLabels}>
              <Printer className="w-4 h-4" />
              <span>Print QR Labels</span>
            </Button>
          )}
          <Button onClick={openCreate}>
            <Plus className="w-4 h-4" />
            <span>Add Vehicle</span>
          </Button>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input
            aria-label="Search vehicles"
            placeholder="Search registration, name, brand, or model..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-10"
          />
        </div>

        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
          {(['all', 'active', 'inactive'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-md capitalize whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                statusFilter === tab
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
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
          <CardTitle>Registered Vehicles</CardTitle>
          <CardDescription>
            Vehicles with history cannot be permanently deleted; deactivate them to retire from service.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-6 text-sm text-slate-500">Loading vehicles...</div>
          ) : vehicles.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <p className="text-sm text-slate-600">No vehicles match the current filter.</p>
              <Button variant="outline" size="sm" onClick={openCreate}>
                Add First Vehicle
              </Button>
            </div>
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden lg:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                      <th className="py-3 px-4">Registration &amp; Vehicle</th>
                      <th className="py-3 px-4">Type · Fuel</th>
                      <th className="py-3 px-4 text-right">Current KM</th>
                      <th className="py-3 px-4">Expiries &amp; Service</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {vehicles.map((v) => (
                      <tr key={v.id} className="hover:bg-slate-50/60">
                        <td className="py-3 px-4">
                          <div className="font-mono font-semibold text-slate-900">
                            {v.registrationNumber}
                          </div>
                          <div className="text-xs text-slate-600">
                            {v.name} · {v.brand} {v.model}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-700">
                          {v.vehicleType} · {v.fuelType}
                          {v.reserveCapacityLitres ? (
                            <span className="block text-xs text-slate-500 font-mono tabular-nums">
                              Reserve {v.reserveCapacityLitres} L
                            </span>
                          ) : null}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                          {v.currentKm.toLocaleString('en-IN')} km
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 font-mono tabular-nums space-y-0.5">
                          <div>
                            Ins: {v.insuranceExpiry ?? '—'} · PUC: {v.pucExpiry ?? '—'}
                          </div>
                          <div>
                            Tax: {v.roadTaxExpiry ?? '—'} · Next svc:{' '}
                            {v.nextServiceKm ? `${v.nextServiceKm.toLocaleString('en-IN')} km` : '—'}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs font-medium">
                          {v.isActive ? (
                            <span className="text-emerald-700">Active</span>
                          ) : (
                            <span className="text-slate-500">Inactive</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setQrTarget(v)}
                              title="Printable trip QR code"
                            >
                              <QrCode className="w-3.5 h-3.5" />
                              <span>QR</span>
                            </Button>
                            <Button variant="outline" size="sm" onClick={() => openEdit(v)}>
                              <Pencil className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </Button>
                            <Button
                              variant={v.isActive ? 'ghost' : 'secondary'}
                              size="sm"
                              onClick={() => {
                                setStatusTarget(v);
                                setStatusReason('');
                              }}
                            >
                              <Power className="w-3.5 h-3.5" />
                              <span>{v.isActive ? 'Deactivate' : 'Reactivate'}</span>
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile / Tablet list */}
              <div className="lg:hidden divide-y divide-slate-100">
                {vehicles.map((v) => (
                  <div key={v.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="font-mono font-semibold text-slate-900">
                          {v.registrationNumber}
                        </div>
                        <div className="text-sm font-medium text-slate-800">{v.name}</div>
                        <div className="text-xs text-slate-600">
                          {v.brand} {v.model} · {v.vehicleType} · {v.fuelType}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono tabular-nums font-semibold text-slate-900">
                          {v.currentKm.toLocaleString('en-IN')} km
                        </div>
                        <div
                          className={`text-xs font-medium ${
                            v.isActive ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {v.isActive ? 'Active' : 'Inactive'}
                        </div>
                      </div>
                    </div>

                    <div className="text-xs text-slate-600 font-mono tabular-nums">
                      Ins: {v.insuranceExpiry ?? '—'} · PUC: {v.pucExpiry ?? '—'}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button variant="outline" size="sm" onClick={() => setQrTarget(v)}>
                        <QrCode className="w-3.5 h-3.5" />
                        <span>QR Code</span>
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => openEdit(v)}>
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </Button>
                      <Button
                        variant={v.isActive ? 'ghost' : 'secondary'}
                        size="sm"
                        onClick={() => {
                          setStatusTarget(v);
                          setStatusReason('');
                        }}
                      >
                        <Power className="w-3.5 h-3.5" />
                        <span>{v.isActive ? 'Deactivate' : 'Reactivate'}</span>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Create / Edit Vehicle Modal */}
      {modalMode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="vehicle-modal-title"
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-xl border border-slate-200 max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 id="vehicle-modal-title" className="text-base font-semibold text-slate-900">
                {modalMode === 'create' ? 'Add Vehicle' : `Edit ${editingVehicle?.registrationNumber}`}
              </h2>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setModalMode(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="overflow-y-auto px-5 py-5 space-y-5" noValidate>
              {formError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
                >
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="v-reg">Registration Number</Label>
                  <Input
                    id="v-reg"
                    placeholder="e.g. MH12AB1234"
                    {...form.register('registrationNumber')}
                  />
                  {form.formState.errors.registrationNumber && (
                    <p className="text-xs text-red-600">
                      {form.formState.errors.registrationNumber.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="v-name">Vehicle Name</Label>
                  <Input id="v-name" placeholder="e.g. Family Innova" {...form.register('name')} />
                  {form.formState.errors.name && (
                    <p className="text-xs text-red-600">{form.formState.errors.name.message}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="v-brand">Brand</Label>
                  <Input id="v-brand" placeholder="e.g. Toyota" {...form.register('brand')} />
                  {form.formState.errors.brand && (
                    <p className="text-xs text-red-600">{form.formState.errors.brand.message}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="v-model">Model</Label>
                  <Input id="v-model" placeholder="e.g. Innova Crysta" {...form.register('model')} />
                  {form.formState.errors.model && (
                    <p className="text-xs text-red-600">{form.formState.errors.model.message}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="v-type">Vehicle Type</Label>
                  <select
                    id="v-type"
                    className="flex min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900"
                    {...form.register('vehicleType')}
                  >
                    {VEHICLE_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="v-fuel">Fuel Type</Label>
                  <select
                    id="v-fuel"
                    className="flex min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900"
                    {...form.register('fuelType')}
                  >
                    {FUEL_TYPES.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="v-km">Current Odometer (whole km)</Label>
                  <Input
                    id="v-km"
                    type="number"
                    inputMode="numeric"
                    {...form.register('currentKm', { valueAsNumber: true })}
                  />
                  {form.formState.errors.currentKm && (
                    <p className="text-xs text-red-600">
                      {form.formState.errors.currentKm.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="v-reserve">Reserve Capacity (litres, optional)</Label>
                  <Input
                    id="v-reserve"
                    type="number"
                    step="0.1"
                    inputMode="decimal"
                    placeholder="e.g. 6.5"
                    {...form.register('reserveCapacityLitres')}
                  />
                  {form.formState.errors.reserveCapacityLitres && (
                    <p className="text-xs text-red-600">
                      {form.formState.errors.reserveCapacityLitres.message}
                    </p>
                  )}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 space-y-4">
                <h3 className="text-sm font-semibold text-slate-900">
                  Optional Expiry &amp; Service Dates
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="v-ins">Insurance Expiry</Label>
                    <Input id="v-ins" type="date" {...form.register('insuranceExpiry')} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="v-puc">PUC Expiry</Label>
                    <Input id="v-puc" type="date" {...form.register('pucExpiry')} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="v-tax">Road Tax Expiry</Label>
                    <Input id="v-tax" type="date" {...form.register('roadTaxExpiry')} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="v-permit">Permit Expiry</Label>
                    <Input id="v-permit" type="date" {...form.register('permitExpiry')} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="v-fit">Fitness Expiry</Label>
                    <Input id="v-fit" type="date" {...form.register('fitnessExpiry')} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="v-svc-date">Next Service Date</Label>
                    <Input id="v-svc-date" type="date" {...form.register('nextServiceDate')} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="v-svc-km">Next Service KM</Label>
                    <Input
                      id="v-svc-km"
                      type="number"
                      inputMode="numeric"
                      placeholder="e.g. 30000"
                      {...form.register('nextServiceKm')}
                    />
                  </div>
                </div>
              </div>

              {modalMode === 'edit' && (
                <div className="pt-4 border-t border-slate-100 space-y-1.5">
                  <Label htmlFor="v-reason">Reason for Update (optional)</Label>
                  <Input
                    id="v-reason"
                    placeholder="e.g. Renewed insurance policy"
                    value={editReason}
                    onChange={(e) => setEditReason(e.target.value)}
                  />
                </div>
              )}

              <div className="pt-4 border-t border-slate-100 flex justify-end gap-3">
                <Button variant="outline" onClick={() => setModalMode(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={form.formState.isSubmitting}>
                  {form.formState.isSubmitting
                    ? 'Saving...'
                    : modalMode === 'create'
                      ? 'Save Vehicle'
                      : 'Update Vehicle'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Deactivate / Reactivate Modal */}
      {statusTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="vehicle-status-title"
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 p-5 space-y-4">
            <h2 id="vehicle-status-title" className="text-base font-semibold text-slate-900">
              {statusTarget.isActive ? 'Deactivate Vehicle' : 'Reactivate Vehicle'}
            </h2>
            <p className="text-sm text-slate-600">
              {statusTarget.isActive
                ? `${statusTarget.registrationNumber} (${statusTarget.name}) will be hidden from drivers while preserving all audit history.`
                : `${statusTarget.registrationNumber} (${statusTarget.name}) will become active again.`}
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="v-status-reason">Reason (optional)</Label>
              <Input
                id="v-status-reason"
                placeholder="e.g. Vehicle sold or under long-term repair"
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-3">
              <Button variant="outline" onClick={() => setStatusTarget(null)}>
                Cancel
              </Button>
              <Button
                variant={statusTarget.isActive ? 'danger' : 'primary'}
                disabled={statusBusy}
                onClick={handleToggleStatus}
              >
                {statusBusy
                  ? 'Updating...'
                  : statusTarget.isActive
                    ? 'Deactivate'
                    : 'Reactivate'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Printable Vehicle QR Modal */}
      {qrTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="vehicle-qr-title"
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="vehicle-qr-title" className="text-base font-semibold text-slate-900">
                  Trip QR Code · {qrTarget.registrationNumber}
                </h2>
                <p className="text-xs text-slate-600">
                  {qrTarget.name} · {qrTarget.brand} {qrTarget.model}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setQrTarget(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 flex flex-col items-center text-center space-y-3">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`QR code for ${qrTarget.registrationNumber}`}
                  className="w-56 h-56 rounded-lg border border-slate-200 bg-white p-2"
                />
              ) : (
                <div className="w-56 h-56 flex items-center justify-center text-xs text-slate-500">
                  Generating QR code...
                </div>
              )}
              <div className="font-mono font-bold text-slate-900 text-base">
                {qrTarget.registrationNumber}
              </div>
              <div className="text-xs text-slate-600 break-all font-mono">
                /v/{qrTarget.qrCode}
              </div>
            </div>

            <div className="flex flex-wrap justify-between gap-2 print:hidden">
              <Button
                variant="outline"
                size="sm"
                disabled={qrRegenBusy}
                onClick={() => void handleRegenerateQr(qrTarget)}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${qrRegenBusy ? 'animate-spin' : ''}`} />
                <span>New Random Code</span>
              </Button>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setQrTarget(null)}>
                  Close
                </Button>
                <Button onClick={() => window.print()}>
                  <Printer className="w-4 h-4" />
                  <span>Print QR Card</span>
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
