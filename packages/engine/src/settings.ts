import { type Database, schema } from "@vigia/db";

export type Settings = {
  /** The language visitors get when they have not chosen one, or null if the admin never picked. */
  defaultLocale: schema.InstanceLocale | null;
};

export async function getSettings(db: Database): Promise<Settings> {
  const [row] = await db.select().from(schema.settings).limit(1);
  return { defaultLocale: row?.defaultLocale ?? null };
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
