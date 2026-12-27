/** What the status page form shows after an attempt: what was sent, and how it went. */
export type StatusPageFormState = {
  enabled: boolean;
  name: string;
  /** The monitors ticked in the form. */
  monitorIds: string[];
  outcome: "untouched" | "saved" | "invalid" | "notSaved";
};

/** How the last change of the logo went. */
export type LogoFormState = {
  outcome: "untouched" | "saved" | "removed" | "tooLarge" | "notAnImage" | "missing" | "notSaved";
};

/** The status page form as submitted. A box that is not ticked is not sent at all. */
export function readStatusPageForm(formData: FormData): {
  enabled: boolean;
  name: string;
  monitorIds: string[];
} {
  const name = formData.get("name");
  return {
    enabled: formData.get("enabled") === "on",
    name: typeof name === "string" ? name : "",
    monitorIds: formData.getAll("monitorIds").filter((value) => typeof value === "string"),
  };
}

/** The file chosen in the logo form, or null when none was: an empty file input still sends an empty file. */
export function readLogoFile(formData: FormData): File | null {
  const file = formData.get("logo");
  return file instanceof File && file.size > 0 ? file : null;
}
