import { z } from 'zod';
import { TRIP_STATUSES } from '../../db/schema.ts';
import { isValidCalendarDate } from './common.ts';

const MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isValidCalendarMonth(value: string): boolean {
  return MONTH_REGEX.test(value);
}

const optionalCalendarDate = z
  .string()
  .trim()
  .optional()
  .transform((val) => (val === '' ? undefined : val))
  .refine((val) => val === undefined || isValidCalendarDate(val), {
    message: 'Use YYYY-MM-DD date format.',
  });

const optionalPositiveId = z
  .union([z.string(), z.number()])
  .optional()
  .transform((val) => {
    if (val === undefined || val === '') return undefined;
    const n = typeof val === 'number' ? val : Number(val);
    return Number.isNaN(n) ? NaN : n;
  })
  .refine((val) => val === undefined || (Number.isInteger(val) && val > 0), {
    message: 'Invalid filter ID.',
  });

export const adminTripHistoryQuerySchema = z
  .object({
    status: z.enum(['ALL', 'INCOMPLETE', ...TRIP_STATUSES]).optional().default('ALL'),
    vehicleId: optionalPositiveId,
    driverId: optionalPositiveId,
    startDate: optionalCalendarDate,
    endDate: optionalCalendarDate,
    page: z.coerce.number().int().min(1).max(10_000).optional().default(1),
    pageSize: z.coerce.number().int().min(1).max(100).optional().default(20),
  })
  .refine(
    (data) => !data.startDate || !data.endDate || data.startDate <= data.endDate,
    { message: 'Start date cannot be after end date.' }
  );

export const driverTripHistoryQuerySchema = z
  .object({
    status: z.enum(['ALL', 'INCOMPLETE', ...TRIP_STATUSES]).optional().default('ALL'),
    vehicleId: optionalPositiveId,
    startDate: optionalCalendarDate,
    endDate: optionalCalendarDate,
    page: z.coerce.number().int().min(1).max(10_000).optional().default(1),
    pageSize: z.coerce.number().int().min(1).max(100).optional().default(20),
  })
  .refine(
    (data) => !data.startDate || !data.endDate || data.startDate <= data.endDate,
    { message: 'Start date cannot be after end date.' }
  );

export const tripsExportQuerySchema = z
  .object({
    status: z.enum(['ALL', 'INCOMPLETE', ...TRIP_STATUSES]).optional().default('ALL'),
    vehicleId: optionalPositiveId,
    driverId: optionalPositiveId,
    startDate: optionalCalendarDate,
    endDate: optionalCalendarDate,
  })
  .refine(
    (data) => !data.startDate || !data.endDate || data.startDate <= data.endDate,
    { message: 'Start date cannot be after end date.' }
  );

export const REPORT_PERIODS = ['daily', 'weekly', 'monthly', 'custom'] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number];

export const reportQuerySchema = z
  .object({
    period: z.enum(REPORT_PERIODS).optional().default('monthly'),
    date: optionalCalendarDate,
    month: z
      .string()
      .trim()
      .optional()
      .transform((val) => (val === '' ? undefined : val))
      .refine((val) => val === undefined || isValidCalendarMonth(val), {
        message: 'Use YYYY-MM month format.',
      }),
    startDate: optionalCalendarDate,
    endDate: optionalCalendarDate,
    vehicleId: optionalPositiveId,
    driverId: optionalPositiveId,
  })
  .superRefine((data, ctx) => {
    if (data.period === 'custom') {
      if (!data.startDate || !data.endDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Select both start date and end date for a custom range report.',
        });
        return;
      }
      if (data.startDate > data.endDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Start date cannot be after end date.',
        });
      }
    }
  });

export const reportExportQuerySchema = reportQuerySchema.and(
  z.object({
    section: z.enum(['all', 'vehicle', 'driver', 'date']).optional().default('all'),
  })
);

export type AdminTripHistoryQueryInput = z.infer<typeof adminTripHistoryQuerySchema>;
export type DriverTripHistoryQueryInput = z.infer<typeof driverTripHistoryQuerySchema>;
export type TripsExportQueryInput = z.infer<typeof tripsExportQuerySchema>;
export type ReportQueryInput = z.infer<typeof reportQuerySchema>;
export type ReportExportQueryInput = z.infer<typeof reportExportQuerySchema>;
