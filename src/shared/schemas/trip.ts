import { z } from 'zod';

const wholeKmSchema = (message: string) =>
  z
    .number({ message })
    .int('Odometer must be a whole number of kilometres.')
    .min(0, 'Odometer cannot be negative.')
    .max(9_999_999, 'Odometer reading is too high.');

export const ALLOWED_PHOTO_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type AllowedPhotoMimeType = (typeof ALLOWED_PHOTO_MIME_TYPES)[number];

export const photoUploadUrlRequestSchema = z.object({
  contentType: z.enum(ALLOWED_PHOTO_MIME_TYPES, {
    message: 'Only JPEG, PNG, or WebP odometer photos are supported.',
  }),
});

export const startTripSchema = z.object({
  vehicleId: z.number().int().positive('Select a vehicle.'),
  startKm: wholeKmSchema('Enter starting odometer reading in whole km.'),
  purpose: z
    .string()
    .trim()
    .min(2, 'Enter the trip purpose or destination.')
    .max(200, 'Purpose is too long.'),
  confirmLargeGap: z.boolean().optional().default(false),
  clientRequestId: z.string().trim().min(8).max(100).optional(),
});

export const endTripSchema = z.object({
  endKm: wholeKmSchema('Enter ending odometer reading in whole km.'),
  confirmLargeDistance: z.boolean().optional().default(false),
  confirmedAtActualEnd: z.boolean().optional().default(true),
});

export const awaitingReadingSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

export const cancelTripSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, 'Provide a reason for cancelling this trip (at least 3 characters).')
    .max(300, 'Reason is too long.'),
});

export const takeoverTripSchema = z.object({
  readingKm: wholeKmSchema('Enter current odometer reading in whole km.'),
  purpose: z
    .string()
    .trim()
    .min(2, 'Enter the purpose or destination for your trip.')
    .max(200, 'Purpose is too long.'),
  photoPath: z
    .string({ message: 'An odometer photo is required to take over an open trip.' })
    .trim()
    .min(5, 'An odometer photo is required to take over an open trip.')
    .max(300, 'Invalid photo path.'),
  confirmLargeDistance: z.boolean().optional().default(false),
  clientRequestId: z.string().trim().min(8).max(100).optional(),
});

export const closeAwaitingAndStartSchema = z.object({
  readingKm: wholeKmSchema('Enter current odometer reading in whole km.'),
  purpose: z
    .string()
    .trim()
    .min(2, 'Enter the purpose or destination for your new trip.')
    .max(200, 'Purpose is too long.'),
  photoPath: z
    .string({ message: 'An odometer photo is required to close as Estimated and start a new trip.' })
    .trim()
    .min(5, 'An odometer photo is required to close as Estimated and start a new trip.')
    .max(300, 'Invalid photo path.'),
  confirmLargeDistance: z.boolean().optional().default(false),
  clientRequestId: z.string().trim().min(8).max(100).optional(),
});

export const adminCloseTripSchema = z.object({
  endKm: wholeKmSchema('Enter ending odometer reading in whole km.'),
  reason: z
    .string()
    .trim()
    .min(3, 'Provide a reason for closing this trip (at least 3 characters).')
    .max(300, 'Reason is too long.'),
  confirmedAtActualEnd: z.boolean().optional().default(false),
  confirmLargeDistance: z.boolean().optional().default(false),
});

export const acknowledgeEstimatedTripSchema = z.object({
  choice: z.enum(['CONFIRMED', 'DONT_REMEMBER']),
});

export const createCorrectionRequestSchema = z
  .object({
    requestedEndKm: wholeKmSchema('Enter your ending odometer reading in whole km.'),
    reason: z
      .string()
      .trim()
      .max(400, 'Reason is too long.')
      .optional(),
    photoPath: z.string().trim().min(5).max(300).optional(),
  })
  .refine(
    (data) =>
      (typeof data.reason === 'string' && data.reason.trim().length >= 3) ||
      Boolean(data.photoPath),
    {
      message: 'Provide a reason (at least 3 characters) or attach a supporting odometer photo.',
    }
  );

export const reviewCorrectionRequestSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  reviewNote: z.string().trim().max(300).optional(),
});

export const adminCorrectTripPreviewSchema = z.object({
  startKm: wholeKmSchema('Enter valid starting odometer reading in whole km.').optional(),
  endKm: wholeKmSchema('Enter valid ending odometer reading in whole km.').optional(),
  previousTripEndKm: wholeKmSchema(
    'Enter valid previous trip ending odometer reading in whole km.'
  ).optional(),
  nextTripStartKm: wholeKmSchema(
    'Enter valid next trip starting odometer reading in whole km.'
  ).optional(),
});

export const adminCorrectTripSchema = z
  .object({
    startKm: wholeKmSchema('Enter valid starting odometer reading in whole km.').optional(),
    endKm: wholeKmSchema('Enter valid ending odometer reading in whole km.').optional(),
    previousTripEndKm: wholeKmSchema(
      'Enter valid previous trip ending odometer reading in whole km.'
    ).optional(),
    nextTripStartKm: wholeKmSchema(
      'Enter valid next trip starting odometer reading in whole km.'
    ).optional(),
    reason: z
      .string()
      .trim()
      .min(3, 'Provide an audit reason for correcting trip readings.')
      .max(300, 'Reason is too long.'),
  })
  .refine(
    (data) =>
      data.startKm !== undefined ||
      data.endKm !== undefined ||
      data.previousTripEndKm !== undefined ||
      data.nextTripStartKm !== undefined,
    {
      message: 'Specify at least one corrected odometer reading.',
    }
  );

export type PhotoUploadUrlRequestInput = z.input<typeof photoUploadUrlRequestSchema>;
export type StartTripInput = z.input<typeof startTripSchema>;
export type EndTripInput = z.input<typeof endTripSchema>;
export type CancelTripInput = z.infer<typeof cancelTripSchema>;
export type TakeoverTripInput = z.input<typeof takeoverTripSchema>;
export type CloseAwaitingAndStartInput = z.input<typeof closeAwaitingAndStartSchema>;
export type AdminCloseTripInput = z.input<typeof adminCloseTripSchema>;
export type AcknowledgeEstimatedTripInput = z.infer<typeof acknowledgeEstimatedTripSchema>;
export type CreateCorrectionRequestInput = z.input<typeof createCorrectionRequestSchema>;
export type ReviewCorrectionRequestInput = z.infer<typeof reviewCorrectionRequestSchema>;
export type AdminCorrectTripPreviewInput = z.infer<typeof adminCorrectTripPreviewSchema>;
export type AdminCorrectTripInput = z.infer<typeof adminCorrectTripSchema>;
