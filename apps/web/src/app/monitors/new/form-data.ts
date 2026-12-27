import type { MonitorField, MonitorInput } from "@vigia/engine";

export const monitorFields = [
  "name",
  "url",
  "intervalSeconds",
  "timeoutSeconds",
  "acceptedStatusCodes",
  "expectedText",
  "retries",
  "slowThresholdMs",
  "certExpiryDays",
] as const satisfies MonitorField[];

/** What the form shows after a failed attempt: what was typed, and what was wrong with it. */
export type MonitorFormState = {
  values: Partial<Record<MonitorField, string>>;
  invalid: MonitorField[];
  /** The channels ticked in the form. */
  channelIds: string[];
  /** True when the monitor was valid but could not be saved. */
  notSaved: boolean;
  /** What trying the settings out found, when that is what was asked for. */
  test?: { status: "up" | "degraded" | "down"; latencyMs: number | null; message: string };
};

/** Whether the form was sent with the button that tries the settings out, not the one that saves them. */
export function isTest(formData: FormData): boolean {
  return formData.get("intent") === "test";
}

/** The text typed in each field, exactly as submitted. */
export function readFormValues(formData: FormData): Partial<Record<MonitorField, string>> {
  const values: Partial<Record<MonitorField, string>> = {};
  for (const field of monitorFields) {
    const value = formData.get(field);
    if (typeof value === "string") values[field] = value;
  }
  return values;
}

/** The channels ticked in the form. */
export function readChannelIds(formData: FormData): string[] {
  return formData.getAll("channelIds").filter((value) => typeof value === "string");
}

/** Turns the submitted form into a monitor. Blank fields are left out so the defaults apply. */
export function readMonitorForm(formData: FormData): MonitorInput {
  const values = readFormValues(formData);
  const text = (field: MonitorField) => values[field]?.trim() || undefined;
  const number = (field: MonitorField) => {
    const typed = text(field);
    return typed === undefined ? undefined : Number(typed);
  };

  const input: MonitorInput = { url: text("url") ?? "" };
  const optional = {
    name: text("name"),
    intervalSeconds: number("intervalSeconds"),
    timeoutSeconds: number("timeoutSeconds"),
    acceptedStatusCodes: text("acceptedStatusCodes"),
    expectedText: text("expectedText"),
    retries: number("retries"),
    slowThresholdMs: number("slowThresholdMs"),
    certExpiryDays: number("certExpiryDays"),
  };
  for (const [field, value] of Object.entries(optional)) {
    if (value !== undefined) Object.assign(input, { [field]: value });
  }
  const channelIds = readChannelIds(formData);
  if (channelIds.length > 0) input.channelIds = channelIds;
  return input;
}
