"use server";

import { setMonitorChannels } from "@vigia/notify";
import { revalidatePath } from "next/cache";
import type { ChannelMonitorsState } from "@/app/notifications/form-data";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";

export type MonitorChannelsState = {
  channelIds: string[];
  outcome: ChannelMonitorsState["outcome"];
};

/** Saves which channels hear about a monitor. */
export async function saveMonitorChannels(
  monitorId: string,
  _previous: MonitorChannelsState,
  formData: FormData,
): Promise<MonitorChannelsState> {
  await requireAdmin();
  const channelIds = formData.getAll("channelIds").filter((value) => typeof value === "string");
  const db = getDb();
  if (!db) return { channelIds, outcome: "notSaved" };

  try {
    await setMonitorChannels(db, monitorId, channelIds);
  } catch (error) {
    console.error("Could not save the channels of the monitor:", error);
    return { channelIds, outcome: "notSaved" };
  }

  revalidatePath("/notifications");
  revalidatePath(`/monitors/${monitorId}/channels`);
  return { channelIds, outcome: "saved" };
}
