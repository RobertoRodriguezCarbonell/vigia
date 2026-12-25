import { getLocale, getTranslations } from "next-intl/server";
import { chooseLocale } from "@/i18n/actions";
import { locales } from "@/i18n/locale";

export async function LanguageSwitcher() {
  const [t, current] = await Promise.all([getTranslations("LanguageSwitcher"), getLocale()]);

  return (
    <form action={chooseLocale}>
      <fieldset className="flex items-center gap-1 rounded-full border border-line p-1">
        <legend className="sr-only">{t("label")}</legend>
        {locales.map((locale) => (
          <button
            key={locale}
            type="submit"
            name="locale"
            value={locale}
            lang={locale}
            aria-pressed={locale === current}
            className="rounded-full px-3 py-1 text-sm text-muted transition-colors hover:text-ink aria-pressed:bg-ink aria-pressed:text-paper"
          >
            {t(locale)}
          </button>
        ))}
      </fieldset>
    </form>
  );
}
