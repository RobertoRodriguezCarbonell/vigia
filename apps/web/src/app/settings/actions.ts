"use server";

import { setDefaultLocale } from "@vigia/engine";
import { revalidatePath } from "next/cache";
import { isLocale } from "@/i18n/locale";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import type { SettingsFormState } from "./form-state";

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
