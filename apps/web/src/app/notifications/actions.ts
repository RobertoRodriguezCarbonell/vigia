"use server";

import { createChannel, deleteChannel, setChannelMonitors } from "@vigia/notify";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  type ChannelFormState,
  type ChannelMonitorsState,
  readChannelForm,
  readIds,
} from "./form-data";

/** Creates the webhook channel, or sends back what needs fixing. */
export async function addChannel(
  _previous: ChannelFormState,
  formData: FormData,
): Promise<ChannelFormState> {
  await requireAdmin();
  const input = readChannelForm(formData);
  const typed: Omit<ChannelFormState, "invalid" | "outcome"> = {
    values: { name: input.name ?? "", url: input.config.url ?? "" },
    monitorIds: input.monitorIds ?? [],
  };
  const db = getDb();
  if (!db) return { ...typed, invalid: [], outcome: "notSaved" };

  try {
    const result = await createChannel(db, input);
    if (!result.ok) return { ...typed, invalid: result.invalid, outcome: "untouched" };
  } catch (error) {
    console.error("Could not save the channel:", error);
    return { ...typed, invalid: [], outcome: "notSaved" };
  }

  revalidatePath("/notifications");
  // A blank form, ready for another channel.
  return {
    values: { name: "", url: "" },
    monitorIds: typed.monitorIds,
    invalid: [],
    outcome: "saved",
  };
}

/** Saves which monitors a channel hears about. */
export async function saveChannelMonitors(
  channelId: string,
  _previous: ChannelMonitorsState,
  formData: FormData,
): Promise<ChannelMonitorsState> {
  await requireAdmin();
  const monitorIds = readIds(formData, "monitorIds");
  const db = getDb();
  if (!db) return { monitorIds, outcome: "notSaved" };

  try {
    await setChannelMonitors(db, channelId, monitorIds);
  } catch (error) {
    console.error("Could not save the monitors of the channel:", error);
    return { monitorIds, outcome: "notSaved" };
  }

  revalidatePath("/notifications");
  return { monitorIds, outcome: "saved" };
}

/** Deletes a channel, and with it whatever it was still due to send. */
export async function removeChannel(channelId: string): Promise<void> {
  await requireAdmin();
  const db = getDb();
  if (!db) throw new Error("The database is not configured.");
  await deleteChannel(db, channelId);
  revalidatePath("/notifications");
}
