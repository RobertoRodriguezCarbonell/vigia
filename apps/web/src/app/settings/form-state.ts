import type { Locale } from "@/i18n/locale";

export type SettingsFormState = {
  /** The language selected in the form, or null when none is. */
  defaultLocale: Locale | null;
  outcome: "untouched" | "saved" | "notSaved";
};

export type RetentionFormState = {
  /** The number of days as typed in the form. */
  retentionDays: string;
  outcome: "untouched" | "saved" | "invalid" | "notSaved";
};
