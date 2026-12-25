import { getSettings } from "@vigia/engine";
import { cache } from "react";
import type { Locale } from "@/i18n/locale";
import { getDb } from "./db";

/**
 * The language the admin set for the installation, or null when there is none
 * or the database cannot say. Asked at most once per request.
 */
export const readDefaultLocale = cache(async (): Promise<Locale | null> => {
  const db = getDb();
  if (!db) return null;
  try {
    return (await getSettings(db)).defaultLocale;
  } catch (error) {
    console.error("Could not read the installation settings:", error);
    return null;
  }
});
