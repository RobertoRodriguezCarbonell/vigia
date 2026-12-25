"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { type Locale, locales } from "@/i18n/locale";
import { saveSettings } from "./actions";
import type { SettingsFormState } from "./form-state";

export function SettingsForm(props: { defaultLocale: Locale | null }) {
  const t = useTranslations("Settings");
  const tLanguages = useTranslations("LanguageSwitcher");
  const initial: SettingsFormState = { defaultLocale: props.defaultLocale, outcome: "untouched" };
  const [state, formAction, pending] = useActionState(saveSettings, initial);

  return (
    <form action={formAction} className="flex flex-col gap-6">
      <fieldset aria-describedby="defaultLocale-help" className="flex flex-col gap-3">
        <legend className="font-medium">{t("defaultLocale.label")}</legend>
        <p id="defaultLocale-help" className="mt-1.5 text-sm text-muted">
          {t("defaultLocale.help")}
        </p>
        <div className="flex flex-col divide-y divide-line rounded-md border border-line">
          {locales.map((locale) => (
            <label key={locale} className="flex cursor-pointer items-center gap-3 px-4 py-3">
              <input
                type="radio"
                name="defaultLocale"
                value={locale}
                defaultChecked={locale === state.defaultLocale}
                required
                className="size-4 accent-ink"
              />
              <span lang={locale}>{tLanguages(locale)}</span>
            </label>
          ))}
        </div>
        {state.defaultLocale === null && (
          <p className="text-sm text-muted">{t("defaultLocale.unset")}</p>
        )}
      </fieldset>

      <div className="flex items-center gap-4">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-ink px-4 py-2 font-medium text-paper disabled:opacity-60"
        >
          {pending ? t("saving") : t("save")}
        </button>
        {/* Always present so screen readers announce the change. */}
        <p aria-live="polite" className="text-sm">
          {!pending && state.outcome === "saved" && <span className="text-up">{t("saved")}</span>}
          {!pending && state.outcome === "notSaved" && (
            <span className="text-down">{t("notSaved")}</span>
          )}
        </p>
      </div>
    </form>
  );
}
