import { z } from 'zod';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function isValidCalendarDate(value: string): boolean {
  if (!DATE_REGEX.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

export const optionalDateSchema = z
  .union([z.string(), z.null(), z.undefined()])
  .optional()
  .transform((val) => {
    if (val === null || val === undefined) return null;
    const trimmed = val.trim();
    return trimmed === '' ? null : trimmed;
  })
  .refine((val) => val === null || isValidCalendarDate(val), {
    message: 'Use YYYY-MM-DD date format.',
  });

export const optionalWholeKmSchema = z
  .union([z.number(), z.string(), z.null(), z.undefined()])
  .optional()
  .transform((val) => {
    if (val === null || val === undefined || val === '') return null;
    const num = typeof val === 'number' ? val : Number(val);
    return Number.isNaN(num) ? null : num;
  })
  .refine((val) => val === null || (Number.isInteger(val) && val >= 0 && val <= 9_999_999), {
    message: 'Enter a valid whole number of kilometres.',
  });

export const optionalPositiveLitresSchema = z
  .union([z.number(), z.string(), z.null(), z.undefined()])
  .optional()
  .transform((val) => {
    if (val === null || val === undefined || val === '') return null;
    const num = typeof val === 'number' ? val : Number(val);
    return Number.isNaN(num) ? null : num;
  })
  .refine((val) => val === null || (Number.isFinite(val) && val > 0 && val <= 500), {
    message: 'Reserve capacity must be between 0.1 and 500 litres.',
  });
