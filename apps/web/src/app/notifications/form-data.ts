import type { ChannelInput } from "@vigia/notify";

type ChannelType = ChannelInput["type"];

/** The settings each kind of channel asks for, by the name of their field. */
const settingsOf = {
  email: ["host", "port", "security", "username", "password", "from", "to"],
  webhook: ["url"],
  discord: ["webhookUrl"],
  slack: ["webhookUrl"],
  telegram: ["botToken", "chatId"],
} as const satisfies Record<ChannelType, readonly string[]>;

/** The kinds of channel, in the order the form offers them. */
export const channelTypes = Object.keys(settingsOf) as ChannelType[];

/**
 * Never sent back to the browser after an attempt: the user types it again.
 * The address of a chat webhook and the token of a bot work as passwords.
 */
const SECRET_SETTINGS = ["password", "webhookUrl", "botToken"] as const;

type Setting = (typeof settingsOf)[ChannelType][number];
export type SecretSetting = (typeof SECRET_SETTINGS)[number];

/** What was typed in the new channel form, to show it again. Passwords are left out. */
export type ChannelValues = { type: ChannelType; name: string } & Record<
  Exclude<Setting, SecretSetting>,
  string
>;

export const emptyChannelValues = (type: ChannelType): ChannelValues => ({
  type,
  name: "",
  url: "",
  host: "",
  // What most mail providers use; the form says what to change it to.
  port: "587",
  security: "starttls",
  username: "",
  from: "",
  to: "",
  chatId: "",
});

/** What the new channel form shows after an attempt: what was typed, and how it went. */
export type ChannelFormState = {
  values: ChannelValues;
  /** The monitors ticked in the form. */
  monitorIds: string[];
  /** The fields that were refused. */
  invalid: string[];
  outcome: "untouched" | "saved" | "notSaved";
};

/** How saving the monitors of a channel, or the channels of a monitor, went. */
export type ChannelMonitorsState = {
  monitorIds: string[];
  outcome: "untouched" | "saved" | "notSaved";
};

/** How the test of a channel went. `notSent` means Vigía could not even try. */
export type ChannelTestState =
  { outcome: "untouched" | "sent" | "notSent" } | { outcome: "failed"; error: string };

/** The boxes ticked under one name. */
export function readIds(formData: FormData, name: string): string[] {
  return formData.getAll(name).filter((value) => typeof value === "string");
}

const text = (formData: FormData, name: string) => {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
};

/** The kind of channel the form is about. Anything unknown counts as email, the first choice. */
function readType(formData: FormData): ChannelType {
  const type = text(formData, "type");
  return channelTypes.find((known) => known === type) ?? "email";
}

/** Turns the submitted form into a channel of the kind that was chosen. */
export function readChannelForm(formData: FormData): ChannelInput {
  const type = readType(formData);
  return {
    type,
    name: text(formData, "name"),
    config: Object.fromEntries(settingsOf[type].map((name) => [name, text(formData, name)])),
    monitorIds: readIds(formData, "monitorIds"),
  };
}

/** What was typed, to fill the form again after an attempt that did not save. */
export function readChannelValues(formData: FormData): ChannelValues {
  const type = readType(formData);
  const values = emptyChannelValues(type);
  values.name = text(formData, "name");
  for (const name of settingsOf[type]) {
    if (!(SECRET_SETTINGS as readonly string[]).includes(name)) {
      Object.assign(values, { [name]: text(formData, name) });
    }
  }
  return values;
}
