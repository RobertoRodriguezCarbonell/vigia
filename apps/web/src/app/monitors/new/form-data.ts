import type { MonitorField, MonitorInput } from "@vigia/engine";

export const monitorTypes = ["http", "tcp", "postgres", "redis", "dns", "heartbeat"] as const;
export type MonitorType = (typeof monitorTypes)[number];

/** The record types the form offers. The engine has the list too, and a test keeps them the same. */
export const dnsRecordTypes = ["A", "AAAA", "CNAME", "MX", "TXT", "NS"] as const;

export const monitorFields = [
  "name",
  "url",
  "allowPrivate",
  "host",
  "port",
  "connectionString",
  "hostname",
  "recordType",
  "expectedValue",
  "intervalSeconds",
  "timeoutSeconds",
  "graceSeconds",
  "acceptedStatusCodes",
  "expectedText",
  "username",
  "password",
  "retries",
  "slowThresholdMs",
  "certExpiryDays",
] as const satisfies MonitorField[];

/** Never sent back to the browser after an attempt: the form keeps what was typed on its own. */
const SECRET_FIELDS: readonly MonitorField[] = ["connectionString", "password"];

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

/** What the form says the monitor checks. HTTP unless it says otherwise. */
export function readType(formData: FormData): MonitorType {
  const type = formData.get("type");
  return monitorTypes.find((known) => known === type) ?? "http";
}

/** The text typed in each field, exactly as submitted. */
function readFields(formData: FormData): Partial<Record<MonitorField, string>> {
  const values: Partial<Record<MonitorField, string>> = {};
  for (const field of monitorFields) {
    const value = formData.get(field);
    if (typeof value === "string") values[field] = value;
  }
  return values;
}

/** What was typed, to show it again. A connection string is left out: it holds a password. */
export function readFormValues(formData: FormData): Partial<Record<MonitorField, string>> {
  const values = readFields(formData);
  for (const field of SECRET_FIELDS) delete values[field];
  return values;
}

/** The channels ticked in the form. */
export function readChannelIds(formData: FormData): string[] {
  return formData.getAll("channelIds").filter((value) => typeof value === "string");
}

/** Turns the submitted form into a monitor. Blank fields are left out so the defaults apply. */
export function readMonitorForm(formData: FormData): MonitorInput {
  const values = readFields(formData);
  const text = (field: MonitorField) => values[field]?.trim() || undefined;
  const number = (field: MonitorField) => {
    const typed = text(field);
    return typed === undefined ? undefined : Number(typed);
  };

  const common = {
    name: text("name"),
    intervalSeconds: number("intervalSeconds"),
    timeoutSeconds: number("timeoutSeconds"),
    retries: number("retries"),
    slowThresholdMs: number("slowThresholdMs"),
  };
  // The fields of the other types may come along, hidden or stale: they are not read.
  const type = readType(formData);
  let input: MonitorInput;
  let optional: Record<string, string | number | undefined>;
  if (type === "heartbeat") {
    // It waits to be called: there is no timeout, retry or slow answer to read.
    input = { type };
    optional = {
      name: common.name,
      intervalSeconds: common.intervalSeconds,
      graceSeconds: number("graceSeconds"),
    };
  } else if (type === "dns") {
    input = {
      type,
      hostname: text("hostname") ?? "",
      expectedValue: text("expectedValue") ?? "",
    };
    optional = { ...common, recordType: text("recordType") };
  } else if (type === "postgres" || type === "redis") {
    // Blank is left out: when changing a monitor, it means the saved one stays.
    input = { type };
    optional = { ...common, connectionString: text("connectionString") };
  } else if (type === "tcp") {
    // A blank port is kept as not a number, so it is reported as invalid.
    input = { type: "tcp", host: text("host") ?? "", port: number("port") ?? Number.NaN };
    optional = common;
  } else {
    input = { url: text("url") ?? "" };
    optional = {
      ...common,
      acceptedStatusCodes: text("acceptedStatusCodes"),
      expectedText: text("expectedText"),
      certExpiryDays: number("certExpiryDays"),
    };
    Object.assign(optional, { username: text("username") });
    // As it was typed, spaces included. Blank is left out: when changing a monitor, the saved one stays.
    if (values.password) Object.assign(input, { password: values.password });
    // Only when it is ticked: left out, the address itself says whether it is a private one.
    if (text("allowPrivate") === "on") Object.assign(input, { allowPrivate: true });
  }
  for (const [field, value] of Object.entries(optional)) {
    if (value !== undefined) Object.assign(input, { [field]: value });
  }
  const channelIds = readChannelIds(formData);
  if (channelIds.length > 0) input.channelIds = channelIds;
  return input;
}
