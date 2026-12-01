import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { KeyRound, Pencil, Plus, Power, Search, X } from 'lucide-react';
import { ApiError, apiRequest, type ClientUser } from '../../lib/api';
import {
  createDriverSchema,
  resetDriverPasswordSchema,
  updateDriverSchema,
  type CreateDriverFormValues,
  type ResetDriverPasswordInput,
  type UpdateDriverFormValues,
} from '../../shared/schemas/driver';
import { Button } from '../ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Input } from '../ui/input';
import { Label } from '../ui/label';

interface DriversPanelProps {
  token: string;
}

export function DriversPanel({ token }: DriversPanelProps) {
  const [drivers, setDrivers] = useState<ClientUser[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [editTarget, setEditTarget] = useState<ClientUser | null>(null);
  const [resetTarget, setResetTarget] = useState<ClientUser | null>(null);
  const [statusTarget, setStatusTarget] = useState<ClientUser | null>(null);
  const [statusReason, setStatusReason] = useState('');
  const [statusBusy, setStatusBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const createForm = useForm<CreateDriverFormValues>({
    resolver: zodResolver(createDriverSchema),
    defaultValues: { username: '', name: '', password: '', licenceExpiry: '' },
  });

  const editForm = useForm<UpdateDriverFormValues>({
    resolver: zodResolver(updateDriverSchema),
    defaultValues: { username: '', name: '', licenceExpiry: '', reason: '' },
  });

  const resetForm = useForm<ResetDriverPasswordInput>({
    resolver: zodResolver(resetDriverPasswordSchema),
    defaultValues: { newPassword: '', reason: '' },
  });

  const loadDrivers = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      params.set('status', statusFilter);
      const res = await apiRequest<{ drivers: ClientUser[] }>(
        `/api/admin/drivers?${params.toString()}`,
        { token }
      );
      setDrivers(res.drivers);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load drivers.');
    } finally {
      setIsLoading(false);
    }
  }, [token, search, statusFilter]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void loadDrivers();
    }, 150);
    return () => window.clearTimeout(handle);
  }, [loadDrivers]);

  const handleCreate = createForm.handleSubmit(async (values) => {
    setModalError(null);
    try {
      await apiRequest('/api/admin/drivers', {
        method: 'POST',
        token,
        body: values,
      });
      setShowCreate(false);
      createForm.reset({ username: '', name: '', password: '', licenceExpiry: '' });
      await loadDrivers();
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : 'Unable to create driver.');
    }
  });

  const handleEdit = editForm.handleSubmit(async (values) => {
    if (!editTarget) return;
    setModalError(null);
    try {
      await apiRequest(`/api/admin/drivers/${editTarget.id}`, {
        method: 'PATCH',
        token,
        body: values,
      });
      setEditTarget(null);
      await loadDrivers();
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : 'Unable to update driver.');
    }
  });

  const handleResetPassword = resetForm.handleSubmit(async (values) => {
    if (!resetTarget) return;
    setModalError(null);
    try {
      await apiRequest(`/api/admin/drivers/${resetTarget.id}/reset-password`, {
        method: 'POST',
        token,
        body: values,
      });
      setResetTarget(null);
      resetForm.reset({ newPassword: '', reason: '' });
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : 'Unable to reset password.');
    }
  });

  const handleToggleStatus = async () => {
    if (!statusTarget) return;
    setStatusBusy(true);
    setError(null);
    try {
      await apiRequest(`/api/admin/drivers/${statusTarget.id}/status`, {
        method: 'POST',
        token,
        body: {
          isActive: !statusTarget.isActive,
          reason: statusReason.trim() || undefined,
        },
      });
      setStatusTarget(null);
      setStatusReason('');
      await loadDrivers();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update driver status.');
    } finally {
      setStatusBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Drivers</h1>
          <p className="mt-1 text-sm text-slate-600">
            Create driver accounts, track licence expiry, reset passwords, or revoke access.
          </p>
        </div>
        <Button
          onClick={() => {
            setModalError(null);
            createForm.reset({ username: '', name: '', password: '', licenceExpiry: '' });
            setShowCreate(true);
          }}
        >
          <Plus className="w-4 h-4" />
          <span>Add Driver</span>
        </Button>
      </div>

      <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input
            aria-label="Search drivers"
            placeholder="Search driver name or username/phone..."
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
          <CardTitle>Driver Accounts</CardTitle>
          <CardDescription>
            Deactivating a driver ends all active sessions immediately while keeping historical logs.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-6 text-sm text-slate-500">Loading drivers...</div>
          ) : drivers.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <p className="text-sm text-slate-600">No drivers match the current filter.</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setModalError(null);
                  setShowCreate(true);
                }}
              >
                Create First Driver
              </Button>
            </div>
          ) : (
            <>
              <div className="hidden lg:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                      <th className="py-3 px-4">Driver</th>
                      <th className="py-3 px-4">Username / Phone</th>
                      <th className="py-3 px-4">Licence Expiry</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {drivers.map((d) => (
                      <tr key={d.id} className="hover:bg-slate-50/60">
                        <td className="py-3 px-4 font-medium text-slate-900">{d.name}</td>
                        <td className="py-3 px-4 font-mono text-slate-700">{d.username}</td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-700">
                          {d.licenceExpiry ?? '—'}
                        </td>
                        <td className="py-3 px-4 text-xs font-medium">
                          {d.isActive ? (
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
                              onClick={() => {
                                setModalError(null);
                                editForm.reset({
                                  username: d.username,
                                  name: d.name,
                                  licenceExpiry: d.licenceExpiry ?? '',
                                  reason: '',
                                });
                                setEditTarget(d);
                              }}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setModalError(null);
                                resetForm.reset({ newPassword: '', reason: '' });
                                setResetTarget(d);
                              }}
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              <span>Reset Password</span>
                            </Button>
                            <Button
                              variant={d.isActive ? 'ghost' : 'secondary'}
                              size="sm"
                              onClick={() => {
                                setStatusReason('');
                                setStatusTarget(d);
                              }}
                            >
                              <Power className="w-3.5 h-3.5" />
                              <span>{d.isActive ? 'Deactivate' : 'Reactivate'}</span>
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="lg:hidden divide-y divide-slate-100">
                {drivers.map((d) => (
                  <div key={d.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="font-semibold text-slate-900">{d.name}</div>
                        <div className="text-xs font-mono text-slate-600">{d.username}</div>
                      </div>
                      <div className="text-right">
                        <div
                          className={`text-xs font-medium ${
                            d.isActive ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {d.isActive ? 'Active' : 'Inactive'}
                        </div>
                        <div className="text-xs font-mono tabular-nums text-slate-500">
                          Lic: {d.licenceExpiry ?? '—'}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setModalError(null);
                          editForm.reset({
                            username: d.username,
                            name: d.name,
                            licenceExpiry: d.licenceExpiry ?? '',
                            reason: '',
                          });
                          setEditTarget(d);
                        }}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setModalError(null);
                          resetForm.reset({ newPassword: '', reason: '' });
                          setResetTarget(d);
                        }}
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>Reset Password</span>
                      </Button>
                      <Button
                        variant={d.isActive ? 'ghost' : 'secondary'}
                        size="sm"
                        onClick={() => {
                          setStatusReason('');
                          setStatusTarget(d);
                        }}
                      >
                        <Power className="w-3.5 h-3.5" />
                        <span>{d.isActive ? 'Deactivate' : 'Reactivate'}</span>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Create Driver Modal */}
      {showCreate && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-driver-title"
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 id="create-driver-title" className="text-base font-semibold text-slate-900">
                Create Driver Account
              </h2>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setShowCreate(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {modalError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
              >
                {modalError}
              </div>
            )}

            <form onSubmit={handleCreate} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <Label htmlFor="d-name">Full Name</Label>
                <Input id="d-name" placeholder="e.g. Suresh Kumar" {...createForm.register('name')} />
                {createForm.formState.errors.name && (
                  <p className="text-xs text-red-600">{createForm.formState.errors.name.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="d-username">Username or Phone Number</Label>
                <Input
                  id="d-username"
                  placeholder="e.g. 9876543210 or suresh"
                  {...createForm.register('username')}
                />
                {createForm.formState.errors.username && (
                  <p className="text-xs text-red-600">
                    {createForm.formState.errors.username.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="d-password">Initial Password</Label>
                <Input
                  id="d-password"
                  type="password"
                  placeholder="Minimum 8 characters"
                  {...createForm.register('password')}
                />
                {createForm.formState.errors.password && (
                  <p className="text-xs text-red-600">
                    {createForm.formState.errors.password.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="d-lic">Driving Licence Expiry (optional)</Label>
                <Input id="d-lic" type="date" {...createForm.register('licenceExpiry')} />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <Button variant="outline" onClick={() => setShowCreate(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={createForm.formState.isSubmitting}>
                  {createForm.formState.isSubmitting ? 'Creating...' : 'Create Driver'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Driver Modal */}
      {editTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-driver-title"
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 id="edit-driver-title" className="text-base font-semibold text-slate-900">
                Edit Driver
              </h2>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setEditTarget(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {modalError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
              >
                {modalError}
              </div>
            )}

            <form onSubmit={handleEdit} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <Label htmlFor="ed-name">Full Name</Label>
                <Input id="ed-name" {...editForm.register('name')} />
                {editForm.formState.errors.name && (
                  <p className="text-xs text-red-600">{editForm.formState.errors.name.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ed-username">Username or Phone Number</Label>
                <Input id="ed-username" {...editForm.register('username')} />
                {editForm.formState.errors.username && (
                  <p className="text-xs text-red-600">
                    {editForm.formState.errors.username.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ed-lic">Driving Licence Expiry</Label>
                <Input id="ed-lic" type="date" {...editForm.register('licenceExpiry')} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ed-reason">Reason (optional)</Label>
                <Input
                  id="ed-reason"
                  placeholder="e.g. Updated renewed licence date"
                  {...editForm.register('reason')}
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <Button variant="outline" onClick={() => setEditTarget(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={editForm.formState.isSubmitting}>
                  {editForm.formState.isSubmitting ? 'Saving...' : 'Save Changes'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-pw-title"
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 id="reset-pw-title" className="text-base font-semibold text-slate-900">
                Reset Password · {resetTarget.name}
              </h2>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setResetTarget(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {modalError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
              >
                {modalError}
              </div>
            )}

            <form onSubmit={handleResetPassword} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <Label htmlFor="rp-pw">New Password</Label>
                <Input
                  id="rp-pw"
                  type="password"
                  placeholder="Minimum 8 characters"
                  {...resetForm.register('newPassword')}
                />
                {resetForm.formState.errors.newPassword && (
                  <p className="text-xs text-red-600">
                    {resetForm.formState.errors.newPassword.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="rp-reason">Reason (optional)</Label>
                <Input
                  id="rp-reason"
                  placeholder="e.g. Driver forgot password"
                  {...resetForm.register('reason')}
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <Button variant="outline" onClick={() => setResetTarget(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={resetForm.formState.isSubmitting}>
                  {resetForm.formState.isSubmitting ? 'Resetting...' : 'Reset Password'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Deactivate / Reactivate Driver Modal */}
      {statusTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="driver-status-title"
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 p-5 space-y-4">
            <h2 id="driver-status-title" className="text-base font-semibold text-slate-900">
              {statusTarget.isActive ? 'Deactivate Driver' : 'Reactivate Driver'}
            </h2>
            <p className="text-sm text-slate-600">
              {statusTarget.isActive
                ? `${statusTarget.name} (${statusTarget.username}) will immediately lose all active sessions and will not be able to sign in.`
                : `${statusTarget.name} (${statusTarget.username}) will be able to sign in again.`}
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="d-status-reason">Reason (optional)</Label>
              <Input
                id="d-status-reason"
                placeholder="e.g. No longer driving family vehicles"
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
                    ? 'Deactivate & End Sessions'
                    : 'Reactivate'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
