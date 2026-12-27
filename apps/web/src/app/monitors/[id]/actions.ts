"use server";

import { deleteMonitor, pauseMonitor, resumeMonitor, updateMonitor } from "@vigia/engine";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { isTest, type MonitorFormState, readFormValues, readMonitorForm } from "../new/form-data";
import { trySettings } from "../try-settings";

/**
 * Saves the monitor's settings and returns to its page, or sends back what
 * needs fixing. Sent with the test button, it only tries the settings out.
 */
export async function saveMonitor(
  monitorId: string,
  _previous: MonitorFormState,
  formData: FormData,
): Promise<MonitorFormState> {
  await requireAdmin();
  if (isTest(formData)) return trySettings(formData, monitorId);
  const state = { values: readFormValues(formData), channelIds: [], invalid: [] };
  const db = getDb();
  if (!db) return { ...state, notSaved: true };

  try {
    const result = await updateMonitor(db, monitorId, readMonitorForm(formData));
    if (!result.ok && "invalid" in result) {
      return { ...state, invalid: result.invalid, notSaved: false };
    }
    // Deleted while it was being edited: there is nothing left to save to.
    if (!result.ok) return { ...state, notSaved: true };
  } catch (error) {
    console.error("Could not save the monitor:", error);
    return { ...state, notSaved: true };
  }

  revalidatePath("/");
  redirect(`/monitors/${monitorId}`);
}

/** Stops checking the monitor, or puts it back to work. */
export async function setMonitorPaused(monitorId: string, paused: boolean): Promise<void> {
  await requireAdmin();
  const db = getDb();
  if (!db) throw new Error("DATABASE_URL is not set.");
  await (paused ? pauseMonitor(db, monitorId) : resumeMonitor(db, monitorId));
  revalidatePath("/");
  revalidatePath(`/monitors/${monitorId}`);
}

/** Deletes the monitor with its history and returns to the dashboard. */
export async function removeMonitor(monitorId: string): Promise<void> {
  await requireAdmin();
  const db = getDb();
  if (!db) throw new Error("DATABASE_URL is not set.");
  await deleteMonitor(db, monitorId);
  revalidatePath("/");
  redirect("/");
}
