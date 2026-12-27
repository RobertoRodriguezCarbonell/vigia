"use server";

import {
  createChannel,
  deleteChannel,
  sendTestNotification,
  setChannelMonitors,
} from "@vigia/notify";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  type ChannelFormState,
  type ChannelMonitorsState,
  type ChannelTestState,
  emptyChannelValues,
  readChannelForm,
  readChannelValues,
  readIds,
} from "./form-data";

/** Creates the channel, or sends back what needs fixing. */
export async function addChannel(
  _previous: ChannelFormState,
  formData: FormData,
): Promise<ChannelFormState> {
  await requireAdmin();
  const input = readChannelForm(formData);
  const typed: Omit<ChannelFormState, "invalid" | "outcome"> = {
    values: readChannelValues(formData),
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
  // A blank form, ready for another channel of the same kind.
  return {
    values: emptyChannelValues(input.type),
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

/** Sends a test notification through a channel, now, and says how it went. */
export async function testChannel(
  channelId: string,
  _previous: ChannelTestState,
): Promise<ChannelTestState> {
  await requireAdmin();
  const db = getDb();
  if (!db) return { outcome: "notSent" };

  try {
    const result = await sendTestNotification(db, channelId);
    // The test is now in the list of latest notifications.
    revalidatePath("/notifications");
    if (result.ok) return { outcome: "sent" };
    return result.reason === "failed"
      ? { outcome: "failed", error: result.error }
      : { outcome: "notSent" };
  } catch (error) {
    console.error("Could not send the test notification:", error);
    return { outcome: "notSent" };
  }
}

/** Deletes a channel, and with it whatever it was still due to send. */
export async function removeChannel(channelId: string): Promise<void> {
  await requireAdmin();
  const db = getDb();
  if (!db) throw new Error("The database is not configured.");
  await deleteChannel(db, channelId);
  revalidatePath("/notifications");
}
