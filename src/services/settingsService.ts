import { eq } from 'drizzle-orm';
import type { AppDatabase } from '../db/index.ts';
import { settings, type SettingsRecord } from '../db/schema.ts';
import type { UpdateSettingsInput } from '../shared/schemas/settings.ts';
import { recordAuditLog, type AuditActor } from './auditService.ts';

const SETTINGS_ROW_ID = 1;

export async function getSettings(database: AppDatabase): Promise<SettingsRecord> {
  try {
    const existing = await database
      .select()
      .from(settings)
      .where(eq(settings.id, SETTINGS_ROW_ID))
      .limit(1);

    if (existing[0]) {
      return existing[0];
    }

    await database
      .insert(settings)
      .values({
        id: SETTINGS_ROW_ID,
        incompleteTripHours: 12,
        confirmDistanceKm: 500,
        timezone: 'Asia/Kolkata',
      })
      .onConflictDoNothing();

    const created = await database
      .select()
      .from(settings)
      .where(eq(settings.id, SETTINGS_ROW_ID))
      .limit(1);

    return created[0];
  } catch (error) {
    throw new Error('Failed to load fleet settings.', { cause: error });
  }
}

export async function updateSettings(
  database: AppDatabase,
  input: UpdateSettingsInput,
  actor?: AuditActor
): Promise<SettingsRecord> {
  const current = await getSettings(database);

  try {
    return await database.transaction(async (tx) => {
      const [updated] = await tx
        .update(settings)
        .set({
          incompleteTripHours: input.incompleteTripHours,
          confirmDistanceKm: input.confirmDistanceKm,
          updatedAt: new Date(),
        })
        .where(eq(settings.id, SETTINGS_ROW_ID))
        .returning();

      if (actor) {
        await recordAuditLog(tx, {
          actor,
          action: 'SETTINGS_UPDATED',
          entityType: 'settings',
          entityId: SETTINGS_ROW_ID,
          entityLabel: 'Fleet Threshold Settings',
          oldValue: {
            incompleteTripHours: current.incompleteTripHours,
            confirmDistanceKm: current.confirmDistanceKm,
          },
          newValue: {
            incompleteTripHours: updated.incompleteTripHours,
            confirmDistanceKm: updated.confirmDistanceKm,
          },
        });
      }

      return updated;
    });
  } catch (error) {
    throw new Error('Failed to update fleet settings.', { cause: error });
  }
}
