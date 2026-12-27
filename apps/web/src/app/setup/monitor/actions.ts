"use server";

import { createMonitor } from "@vigia/engine";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import type { FirstMonitorState } from "./form-state";

const text = (value: FormDataEntryValue | null) => (typeof value === "string" ? value : "");

/**
 * Adds the first monitor from the wizard: a web address, with everything else
 * as Vigía sets it by default. Then on to the next step.
 */
export async function addFirstMonitor(
  _previous: FirstMonitorState,
  formData: FormData,
): Promise<FirstMonitorState> {
  await requireAdmin();
  const state = { url: text(formData.get("url")), name: text(formData.get("name")) };
  const db = getDb();
  if (!db) return { ...state, invalid: [], notSaved: true };

  try {
    const result = await createMonitor(db, {
      url: state.url,
      name: state.name.trim() || undefined,
    });
    if (!result.ok) {
      const invalid = (["url", "name"] as const).filter((field) => result.invalid.includes(field));
      return { ...state, invalid, notSaved: false };
    }
  } catch (error) {
    console.error("Could not save the first monitor:", error);
    return { ...state, invalid: [], notSaved: true };
  }

  revalidatePath("/");
  redirect("/setup/notifications");
}
