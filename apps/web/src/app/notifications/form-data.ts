import type { ChannelInput } from "@vigia/notify";

/** What the new channel form shows after an attempt: what was typed, and how it went. */
export type ChannelFormState = {
  values: { name: string; url: string };
  /** The monitors ticked in the form. */
  monitorIds: string[];
  /** The fields that were refused. */
  invalid: string[];
  outcome: "untouched" | "saved" | "notSaved";
};

/** How saving the monitors of a channel went. */
export type ChannelMonitorsState = {
  monitorIds: string[];
  outcome: "untouched" | "saved" | "notSaved";
};

/** The boxes ticked under one name. */
export function readIds(formData: FormData, name: string): string[] {
  return formData.getAll(name).filter((value) => typeof value === "string");
}

const text = (formData: FormData, name: string) => {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
};

/** Turns the submitted form into a webhook channel. */
export function readChannelForm(formData: FormData): ChannelInput {
  return {
    type: "webhook",
    name: text(formData, "name"),
    config: { url: text(formData, "url") },
    monitorIds: readIds(formData, "monitorIds"),
  };
}
