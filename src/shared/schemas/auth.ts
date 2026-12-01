import { z } from 'zod';

export const loginSchema = z.object({
  username: z
    .string()
    .trim()
    .min(2, 'Enter your username or phone number.')
    .max(64, 'Username is too long.'),
  password: z
    .string()
    .min(1, 'Password is required.')
    .max(128, 'Password is too long.'),
});

export const bootstrapAdminSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters.')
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
});

export type LoginInput = z.infer<typeof loginSchema>;
export type BootstrapAdminInput = z.infer<typeof bootstrapAdminSchema>;
