import { z } from 'zod';
import { isValidCalendarDate } from './common.ts';

export const auditLogQuerySchema = z.object({
  entityType: z
    .enum(['all', 'vehicle', 'user', 'trip', 'correction', 'settings'])
    .optional()
    .default('all'),
  action: z.string().trim().max(80).optional(),
  search: z.string().trim().max(100).optional(),
  from: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || isValidCalendarDate(v), { message: 'Invalid from date.' }),
  to: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || isValidCalendarDate(v), { message: 'Invalid to date.' }),
  limit: z.coerce.number().int().min(1).max(200).optional().default(100),
});

export type AuditLogQueryInput = z.infer<typeof auditLogQuerySchema>;
