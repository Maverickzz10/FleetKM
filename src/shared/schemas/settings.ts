import { z } from 'zod';

export const updateSettingsSchema = z.object({
  incompleteTripHours: z
    .number({ message: 'Enter a whole number of hours.' })
    .int('Must be a whole number of hours.')
    .min(1, 'Must be at least 1 hour.')
    .max(168, 'Cannot exceed 168 hours.'),
  confirmDistanceKm: z
    .number({ message: 'Enter a whole number of kilometres.' })
    .int('Must be a whole number of kilometres.')
    .min(10, 'Must be at least 10 km.')
    .max(10000, 'Cannot exceed 10,000 km.'),
});

export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;
