import { DEFAULT_RETENTION_DAYS, getSettings, type Settings } from "@vigia/engine";
import { cache } from "react";
import type { Locale } from "@/i18n/locale";
import { getDb } from "./db";

/** What the admin set for the installation, or null when the database cannot say. Asked at most once per request. */
const readSettings = cache(async (): Promise<Settings | null> => {
  const db = getDb();
  if (!db) return null;
  try {
    return await getSettings(db);
  } catch (error) {
    console.error("Could not read the installation settings:", error);
    return null;
  }
});

/**
 * The language the admin set for the installation, or null when there is none
 * or the database cannot say.
 */
export async function readDefaultLocale(): Promise<Locale | null> {
  return (await readSettings())?.defaultLocale ?? null;
}

/** How many days check results are kept; the default when the database cannot say. */
export async function readRetentionDays(): Promise<number> {
  return (await readSettings())?.retentionDays ?? DEFAULT_RETENTION_DAYS;
}
