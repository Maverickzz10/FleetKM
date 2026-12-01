import { z } from 'zod';
import { FUEL_TYPES, VEHICLE_TYPES } from '../../db/schema.ts';
import {
  optionalDateSchema,
  optionalPositiveLitresSchema,
  optionalWholeKmSchema,
} from './common.ts';

export const vehicleFormSchema = z.object({
  registrationNumber: z
    .string()
    .trim()
    .min(2, 'Registration number is required.')
    .max(24, 'Registration number is too long.'),
  name: z
    .string()
    .trim()
    .min(2, 'Vehicle name is required.')
    .max(80, 'Vehicle name is too long.'),
  brand: z
    .string()
    .trim()
    .min(1, 'Brand is required.')
    .max(60, 'Brand is too long.'),
  model: z
    .string()
    .trim()
    .min(1, 'Model is required.')
    .max(60, 'Model is too long.'),
  vehicleType: z.enum(VEHICLE_TYPES),
  fuelType: z.enum(FUEL_TYPES),
  currentKm: z
    .number({ message: 'Enter current odometer reading in whole km.' })
    .int('Odometer must be a whole number of kilometres.')
    .min(0, 'Odometer cannot be negative.')
    .max(9_999_999, 'Odometer reading is too high.'),
  reserveCapacityLitres: optionalPositiveLitresSchema,
  insuranceExpiry: optionalDateSchema,
  pucExpiry: optionalDateSchema,
  roadTaxExpiry: optionalDateSchema,
  permitExpiry: optionalDateSchema,
  fitnessExpiry: optionalDateSchema,
  nextServiceKm: optionalWholeKmSchema,
  nextServiceDate: optionalDateSchema,
});

export const createVehicleSchema = vehicleFormSchema;

export const updateVehicleSchema = vehicleFormSchema.extend({
  reason: z.string().trim().max(300).optional(),
});

export const vehicleStatusSchema = z.object({
  isActive: z.boolean(),
  reason: z.string().trim().max(300).optional(),
});

export const regenerateVehicleQrSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

export type VehicleFormValues = z.input<typeof vehicleFormSchema>;
export type CreateVehicleInput = z.output<typeof createVehicleSchema>;
export type UpdateVehicleInput = z.output<typeof updateVehicleSchema>;
export type VehicleStatusInput = z.infer<typeof vehicleStatusSchema>;
export type RegenerateVehicleQrInput = z.infer<typeof regenerateVehicleQrSchema>;
