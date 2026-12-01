import { z } from 'zod';
import { optionalDateSchema } from './common.ts';

export const createDriverSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Username or phone must be at least 3 characters.')
    .max(64, 'Username is too long.')
    .regex(/^[a-zA-Z0-9._+@\-]+$/, 'Use letters, numbers, @, +, ., _, or - only.'),
  name: z
    .string()
    .trim()
    .min(2, 'Full name is required.')
    .max(80, 'Name is too long.'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password is too long.'),
  licenceExpiry: optionalDateSchema,
});

export const updateDriverSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Username or phone must be at least 3 characters.')
    .max(64, 'Username is too long.')
    .regex(/^[a-zA-Z0-9._+@\-]+$/, 'Use letters, numbers, @, +, ., _, or - only.'),
  name: z
    .string()
    .trim()
    .min(2, 'Full name is required.')
    .max(80, 'Name is too long.'),
  licenceExpiry: optionalDateSchema,
  reason: z.string().trim().max(300).optional(),
});

export const resetDriverPasswordSchema = z.object({
  newPassword: z
    .string()
    .min(8, 'New password must be at least 8 characters.')
    .max(128, 'Password is too long.'),
  reason: z.string().trim().max(300).optional(),
});

export const driverStatusSchema = z.object({
  isActive: z.boolean(),
  reason: z.string().trim().max(300).optional(),
});

export type CreateDriverFormValues = z.input<typeof createDriverSchema>;
export type CreateDriverInput = z.output<typeof createDriverSchema>;
export type UpdateDriverFormValues = z.input<typeof updateDriverSchema>;
export type UpdateDriverInput = z.output<typeof updateDriverSchema>;
export type ResetDriverPasswordInput = z.infer<typeof resetDriverPasswordSchema>;
export type DriverStatusInput = z.infer<typeof driverStatusSchema>;
