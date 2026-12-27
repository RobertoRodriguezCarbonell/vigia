"use server";

import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { finishWizard } from "@/lib/setup-wizard";
import { addChannel } from "../../notifications/actions";
import type { ChannelFormState } from "../../notifications/form-data";

/** Adds the first channel from the wizard, as the Notifications screen would, and ends the wizard. */
export async function addFirstChannel(
  previous: ChannelFormState,
  formData: FormData,
): Promise<ChannelFormState> {
  await requireAdmin();
  const state = await addChannel(previous, formData);
  if (state.outcome !== "saved") return state;
  await finishWizard();
  redirect("/");
}

/** Ends the wizard without a channel: one can be added later, under Notifications. */
export async function skipFirstChannel(): Promise<void> {
  await requireAdmin();
  await finishWizard();
  redirect("/");
}
