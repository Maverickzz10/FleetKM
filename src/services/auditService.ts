import { and, desc, eq, gte, ilike, lte, or, type SQL } from 'drizzle-orm';
import type { AppDatabase } from '../db/index.ts';
import { auditLogs, type AuditLogRecord } from '../db/schema.ts';
import { kolkataEndOfDayUtc, kolkataStartOfDayUtc } from '../lib/dateTime.ts';
import type { AuditLogQueryInput } from '../shared/schemas/audit.ts';

export type DbExecutor =
  | AppDatabase
  | Parameters<Parameters<AppDatabase['transaction']>[0]>[0];

export interface AuditActor {
  id: number | null;
  username: string;
}

export interface RecordAuditLogInput {
  actor: AuditActor;
  action: string;
  entityType: 'vehicle' | 'user' | 'trip' | 'correction' | 'settings';
  entityId: string | number;
  entityLabel: string;
  oldValue?: Record<string, unknown> | null;
  newValue?: Record<string, unknown> | null;
  reason?: string | null;
}

const SENSITIVE_KEY_PATTERN = /password|hash|secret|token/i;

export function sanitizeAuditValue(
  value: Record<string, unknown> | null | undefined
): Record<string, unknown> | null {
  if (!value) return null;
  const sanitized: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      continue;
    }
    if (entry && typeof entry === 'object' && !Array.isArray(entry) && !(entry instanceof Date)) {
      sanitized[key] = sanitizeAuditValue(entry as Record<string, unknown>);
    } else if (entry instanceof Date) {
      sanitized[key] = entry.toISOString();
    } else {
      sanitized[key] = entry;
    }
  }
  return sanitized;
}

/**
 * Single shared audit logging helper.
 * Always invoke with the active database transaction (`tx`) so the audit entry
 * commits atomically with the underlying mutation.
 */
export async function recordAuditLog(
  executor: DbExecutor,
  input: RecordAuditLogInput
): Promise<AuditLogRecord> {
  const [inserted] = await executor
    .insert(auditLogs)
    .values({
      actorUserId: input.actor.id,
      actorUsername: input.actor.username,
      action: input.action,
      entityType: input.entityType,
      entityId: String(input.entityId),
      entityLabel: input.entityLabel,
      oldValue: sanitizeAuditValue(input.oldValue),
      newValue: sanitizeAuditValue(input.newValue),
      reason: input.reason?.trim() ? input.reason.trim() : null,
    })
    .returning();

  return inserted;
}

export async function listAuditLogs(
  database: AppDatabase,
  filters: AuditLogQueryInput
): Promise<AuditLogRecord[]> {
  const conditions: SQL[] = [];

  if (filters.entityType && filters.entityType !== 'all') {
    conditions.push(eq(auditLogs.entityType, filters.entityType));
  }

  if (filters.action) {
    conditions.push(eq(auditLogs.action, filters.action));
  }

  if (filters.from) {
    conditions.push(gte(auditLogs.createdAt, kolkataStartOfDayUtc(filters.from)));
  }

  if (filters.to) {
    conditions.push(lte(auditLogs.createdAt, kolkataEndOfDayUtc(filters.to)));
  }

  if (filters.search) {
    const pattern = `%${filters.search}%`;
    const searchCond = or(
      ilike(auditLogs.actorUsername, pattern),
      ilike(auditLogs.entityLabel, pattern),
      ilike(auditLogs.action, pattern),
      ilike(auditLogs.reason, pattern)
    );
    if (searchCond) {
      conditions.push(searchCond);
    }
  }

  try {
    const query = database
      .select()
      .from(auditLogs)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(filters.limit ?? 100);

    return await query;
  } catch (error) {
    throw new Error('Failed to load audit logs.', { cause: error });
  }
}
