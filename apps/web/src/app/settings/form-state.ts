import type { Locale } from "@/i18n/locale";

export type SettingsFormState = {
  /** The language selected in the form, or null when none is. */
  defaultLocale: Locale | null;
  outcome: "untouched" | "saved" | "notSaved";
};
