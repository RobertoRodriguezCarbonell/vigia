"use server";

import { setDefaultLocale, setRetentionDays } from "@vigia/engine";
import { revalidatePath } from "next/cache";
import { isLocale } from "@/i18n/locale";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { readRetentionForm } from "./form-data";
import type { RetentionFormState, SettingsFormState } from "./form-state";

/** Saves the installation's default language. */
export async function saveSettings(
  previous: SettingsFormState,
  formData: FormData,
): Promise<SettingsFormState> {
  await requireAdmin();
  const defaultLocale = formData.get("defaultLocale");
  if (!isLocale(defaultLocale)) return { ...previous, outcome: "untouched" };

  const db = getDb();
  if (!db) return { defaultLocale, outcome: "notSaved" };
  try {
    await setDefaultLocale(db, defaultLocale);
  } catch (error) {
    console.error("Could not save the settings:", error);
    return { defaultLocale, outcome: "notSaved" };
  }

  // Every page may now be in another language.
  revalidatePath("/", "layout");
  return { defaultLocale, outcome: "saved" };
}

/** Saves how many days check results are kept. */
export async function saveRetention(
  _previous: RetentionFormState,
  formData: FormData,
): Promise<RetentionFormState> {
  await requireAdmin();
  const { typed, retentionDays } = readRetentionForm(formData);

  const db = getDb();
  if (!db) return { retentionDays: typed, outcome: "notSaved" };
  try {
    const saved = await setRetentionDays(db, retentionDays);
    if (!saved) return { retentionDays: typed, outcome: "invalid" };
  } catch (error) {
    console.error("Could not save the retention period:", error);
    return { retentionDays: typed, outcome: "notSaved" };
  }

  revalidatePath("/settings");
  return { retentionDays: String(retentionDays), outcome: "saved" };
}
