"use server";

import { MAX_LOGO_BYTES, saveStatusPage, setStatusPageLogo } from "@vigia/engine";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  type LogoFormState,
  readLogoFile,
  readStatusPageForm,
  type StatusPageFormState,
} from "./form-data";

/** What changes when the status page does: the page itself and the screen that sets it up. */
function refreshPages() {
  revalidatePath("/status");
  revalidatePath("/settings/status-page");
}

/** Saves whether the page is public, its name and the monitors it shows. */
export async function saveStatusPageSettings(
  _previous: StatusPageFormState,
  formData: FormData,
): Promise<StatusPageFormState> {
  await requireAdmin();
  const input = readStatusPageForm(formData);
  const state = { ...input, invalidName: false, invalidMonitorIds: [] };
  const db = getDb();
  if (!db) return { ...state, outcome: "notSaved" };

  try {
    const result = await saveStatusPage(db, input);
    if (!result.ok) {
      return {
        ...state,
        invalidName: result.invalid.includes("name"),
        invalidMonitorIds: result.monitorIds,
        outcome: "invalid",
      };
    }
  } catch (error) {
    console.error("Could not save the status page:", error);
    return { ...state, outcome: "notSaved" };
  }

  refreshPages();
  return { ...state, name: input.name.trim(), outcome: "saved" };
}

/** Sets the logo to the image that was chosen. */
export async function uploadLogo(
  _previous: LogoFormState,
  formData: FormData,
): Promise<LogoFormState> {
  await requireAdmin();
  const file = readLogoFile(formData);
  if (!file) return { outcome: "missing" };
  // Before reading it: a file this size is not worth holding in memory to refuse.
  if (file.size > MAX_LOGO_BYTES) return { outcome: "tooLarge" };
  const db = getDb();
  if (!db) return { outcome: "notSaved" };

  try {
    const result = await setStatusPageLogo(db, new Uint8Array(await file.arrayBuffer()));
    if (!result.ok) return { outcome: result.reason };
  } catch (error) {
    console.error("Could not save the status page logo:", error);
    return { outcome: "notSaved" };
  }

  refreshPages();
  return { outcome: "saved" };
}

/** Leaves the status page without a logo. */
export async function removeLogo(): Promise<LogoFormState> {
  await requireAdmin();
  const db = getDb();
  if (!db) return { outcome: "notSaved" };

  try {
    await setStatusPageLogo(db, null);
  } catch (error) {
    console.error("Could not remove the status page logo:", error);
    return { outcome: "notSaved" };
  }

  refreshPages();
  return { outcome: "removed" };
}
