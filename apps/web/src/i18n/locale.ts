export const locales = ["en", "es"] as const;
export type Locale = (typeof locales)[number];
export const fallbackLocale: Locale = "en";
export const LOCALE_COOKIE = "vigia_locale";

export type LocaleSignals = {
  /** What the visitor picked in the language switcher, if anything. */
  chosen?: string | null;
  /** The language the admin set for the installation, if any. */
  instanceDefault?: string | null;
  /** The browser's Accept-Language header. */
  acceptLanguage?: string | null;
};

export function isLocale(value: unknown): value is Locale {
  return locales.includes(value as Locale);
}

/**
 * Decides which language a visitor sees: their own choice first, then the
 * installation's default, then their browser's preference, then English.
 */
export function resolveLocale({ chosen, instanceDefault, acceptLanguage }: LocaleSignals): Locale {
  if (isLocale(chosen)) return chosen;
  if (isLocale(instanceDefault)) return instanceDefault;

  const preferred = (acceptLanguage ?? "")
    .split(",")
    .map((part) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      const weight = q ? Number.parseFloat(q.slice(2)) : 1;
      return {
        language: tag.toLowerCase().split("-")[0],
        weight: Number.isNaN(weight) ? 0 : weight,
      };
    })
    .filter((entry) => entry.weight > 0)
    .sort((a, b) => b.weight - a.weight);

  for (const { language } of preferred) {
    if (isLocale(language)) return language;
  }
  return fallbackLocale;
}
