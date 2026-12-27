/** What the status page form shows after an attempt: what was sent, and how it went. */
export type StatusPageFormState = {
  enabled: boolean;
  name: string;
  /** The monitors ticked in the form. */
  monitorIds: string[];
  /** The public name typed for each monitor, by monitor id. */
  publicNames: Record<string, string>;
  /** Whether the page's own name was refused. */
  invalidName: boolean;
  /** The monitors whose public name was refused, or is missing. */
  invalidMonitorIds: string[];
  outcome: "untouched" | "saved" | "invalid" | "notSaved";
};

/** What the field with a monitor's public name is called in the form. */
export const publicNameField = (monitorId: string) => `publicName.${monitorId}`;
const PUBLIC_NAME_FIELD = /^publicName\.(.+)$/;

/** How the last change of the logo went. */
export type LogoFormState = {
  outcome: "untouched" | "saved" | "removed" | "tooLarge" | "notAnImage" | "missing" | "notSaved";
};

/** The status page form as submitted. A box that is not ticked is not sent at all. */
export function readStatusPageForm(formData: FormData): {
  enabled: boolean;
  name: string;
  monitorIds: string[];
  publicNames: Record<string, string>;
} {
  const name = formData.get("name");
  const publicNames: Record<string, string> = {};
  for (const [field, value] of formData.entries()) {
    const monitorId = PUBLIC_NAME_FIELD.exec(field)?.[1];
    if (monitorId && typeof value === "string") publicNames[monitorId] = value;
  }
  return {
    enabled: formData.get("enabled") === "on",
    name: typeof name === "string" ? name : "",
    monitorIds: formData.getAll("monitorIds").filter((value) => typeof value === "string"),
    publicNames,
  };
}

/** The file chosen in the logo form, or null when none was: an empty file input still sends an empty file. */
export function readLogoFile(formData: FormData): File | null {
  const file = formData.get("logo");
  return file instanceof File && file.size > 0 ? file : null;
}
