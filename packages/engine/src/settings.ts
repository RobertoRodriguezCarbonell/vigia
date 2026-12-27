import { type Database, schema } from "@vigia/db";

export const DEFAULT_RETENTION_DAYS = 30;
/** Less than a day would delete results before their day is added up. */
export const MIN_RETENTION_DAYS = 1;
export const MAX_RETENTION_DAYS = 365;

export type Settings = {
  /** The language visitors get when they have not chosen one, or null if the admin never picked. */
  defaultLocale: schema.InstanceLocale | null;
  /** How many days check results are kept. Daily aggregates are kept without limit. */
  retentionDays: number;
};

export async function getSettings(db: Database): Promise<Settings> {
  const [row] = await db.select().from(schema.settings).limit(1);
  return {
    defaultLocale: row?.defaultLocale ?? null,
    retentionDays: row?.retentionDays ?? DEFAULT_RETENTION_DAYS,
  };
}

/** Sets the language of the installation, for everyone who has not chosen their own. */
export async function setDefaultLocale(
  db: Database,
  defaultLocale: schema.InstanceLocale,
): Promise<void> {
  await db
    .insert(schema.settings)
    .values({ id: 1, defaultLocale })
    .onConflictDoUpdate({ target: schema.settings.id, set: { defaultLocale } });
}

/**
 * Sets how many days check results are kept. Returns false, and saves nothing,
 * unless it is a whole number of days within the limits.
 */
export async function setRetentionDays(db: Database, retentionDays: number): Promise<boolean> {
  const valid =
    Number.isInteger(retentionDays) &&
    retentionDays >= MIN_RETENTION_DAYS &&
    retentionDays <= MAX_RETENTION_DAYS;
  if (!valid) return false;
  await db
    .insert(schema.settings)
    .values({ id: 1, retentionDays })
    .onConflictDoUpdate({ target: schema.settings.id, set: { retentionDays } });
  return true;
}
