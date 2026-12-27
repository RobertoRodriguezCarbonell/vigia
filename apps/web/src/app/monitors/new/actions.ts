"use server";

import { createMonitor } from "@vigia/engine";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { trySettings } from "../try-settings";
import {
  isTest,
  type MonitorFormState,
  readChannelIds,
  readFormValues,
  readMonitorForm,
} from "./form-data";

/**
 * Creates the monitor and returns to the dashboard, or sends back what needs
 * fixing. Sent with the test button, it only tries the settings out.
 */
export async function addMonitor(
  _previous: MonitorFormState,
  formData: FormData,
): Promise<MonitorFormState> {
  await requireAdmin();
  if (isTest(formData)) return trySettings(formData);
  const values = readFormValues(formData);
  const channelIds = readChannelIds(formData);
  const db = getDb();
  if (!db) return { values, channelIds, invalid: [], notSaved: true };

  try {
    const result = await createMonitor(db, readMonitorForm(formData));
    if (!result.ok) return { values, channelIds, invalid: result.invalid, notSaved: false };
  } catch (error) {
    console.error("Could not save the monitor:", error);
    return { values, channelIds, invalid: [], notSaved: true };
  }

  revalidatePath("/");
  redirect("/");
}
