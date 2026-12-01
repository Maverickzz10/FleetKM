import { useCallback, useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { ApiError, apiRequest, type AuditLogItem } from '../../lib/api';
import { formatKolkataDateTime } from '../../lib/dateTime';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Input } from '../ui/input';
import { Label } from '../ui/label';

interface AuditLogsPanelProps {
  token: string;
}

function formatActionLabel(action: string): string {
  return action
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function summarizeValues(val: Record<string, unknown> | null): string {
  if (!val) return '—';
  const entries = Object.entries(val).filter(([, v]) => v !== null && v !== undefined && v !== '');
  if (entries.length === 0) return '—';
  return entries
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' · ');
}

export function AuditLogsPanel({ token }: AuditLogsPanelProps) {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [entityType, setEntityType] = useState<
    'all' | 'vehicle' | 'user' | 'trip' | 'correction' | 'settings'
  >('all');
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set('entityType', entityType);
      if (search.trim()) params.set('search', search.trim());
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);

      const res = await apiRequest<{ logs: AuditLogItem[] }>(
        `/api/admin/audit-logs?${params.toString()}`,
        { token }
      );
      setLogs(res.logs);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load audit logs.');
    } finally {
      setIsLoading(false);
    }
  }, [token, entityType, search, fromDate, toDate]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void loadLogs();
    }, 150);
    return () => window.clearTimeout(handle);
  }, [loadLogs]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Audit Log</h1>
        <p className="mt-1 text-sm text-slate-600">
          Immutable activity history stored in UTC and displayed in Asia/Kolkata time.
        </p>
      </div>

      <Card>
        <CardContent className="py-4 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-end gap-4">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="audit-search">Search</Label>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  id="audit-search"
                  placeholder="Actor, vehicle, driver, action, or reason..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-10"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="audit-from">From (IST)</Label>
              <Input
                id="audit-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="audit-to">To (IST)</Label>
              <Input
                id="audit-to"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-sm font-medium text-slate-800 leading-none">
                Record Type
              </span>
              <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(['all', 'vehicle', 'user', 'trip', 'correction', 'settings'] as const).map(
                  (type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => setEntityType(type)}
                      className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-md capitalize whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        entityType === type
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {type === 'user'
                        ? 'Drivers'
                        : type === 'trip'
                          ? 'Trips'
                          : type === 'correction'
                            ? 'Corrections'
                            : type}
                    </button>
                  )
                )}
              </div>
            </div>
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
        <CardHeader>
          <CardTitle>Activity History</CardTitle>
          <CardDescription>
            Every recorded change is written inside the same database transaction as the update.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-6 text-sm text-slate-500">Loading audit logs...</div>
          ) : logs.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-600">
              No audit entries match your filters yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {logs.map((log) => (
                <div key={log.id} className="p-4 sm:px-6 space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                    <div className="text-sm font-semibold text-slate-900">
                      {formatActionLabel(log.action)} · {log.entityLabel}
                    </div>
                    <div className="text-xs font-mono tabular-nums text-slate-500">
                      {formatKolkataDateTime(log.createdAt)}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    <span>By: {log.actorUsername}</span>
                    <span aria-hidden="true">·</span>
                    <span>Type: {log.entityType}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">ID #{log.entityId}</span>
                    {log.reason && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-800">Reason: {log.reason}</span>
                      </>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1 text-xs">
                    <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
                      <span className="font-medium text-slate-500">Previous: </span>
                      <span className="font-mono text-slate-700 break-words">
                        {summarizeValues(log.oldValue)}
                      </span>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
                      <span className="font-medium text-slate-500">Updated: </span>
                      <span className="font-mono text-slate-900 break-words">
                        {summarizeValues(log.newValue)}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
