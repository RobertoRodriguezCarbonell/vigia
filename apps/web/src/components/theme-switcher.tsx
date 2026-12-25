import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { chooseTheme } from "@/theme/actions";
import { resolveTheme, THEME_COOKIE, type Theme, themes } from "@/theme/theme";

const icons: Record<Theme, ReactNode> = {
  system: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </>
  ),
  light: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" />
    </>
  ),
  dark: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />,
};

export async function ThemeSwitcher() {
  const [t, cookieStore] = await Promise.all([getTranslations("ThemeSwitcher"), cookies()]);
  const current = resolveTheme(cookieStore.get(THEME_COOKIE)?.value);

  return (
    <form action={chooseTheme}>
      <fieldset className="flex items-center gap-1 rounded-full border border-line p-1">
        <legend className="sr-only">{t("label")}</legend>
        {themes.map((theme) => (
          <button
            key={theme}
            type="submit"
            name="theme"
            value={theme}
            title={t(theme)}
            aria-label={t(theme)}
            aria-pressed={theme === current}
            className="rounded-full p-1.5 text-muted transition-colors hover:text-ink aria-pressed:bg-ink aria-pressed:text-paper"
          >
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              className="size-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {icons[theme]}
            </svg>
          </button>
        ))}
      </fieldset>
    </form>
  );
}
