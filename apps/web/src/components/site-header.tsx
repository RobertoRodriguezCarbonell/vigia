import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "./language-switcher";
import { ThemeSwitcher } from "./theme-switcher";

export async function SiteHeader() {
  const t = await getTranslations("Navigation");

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <Link href="/" className="font-mono text-sm tracking-widest uppercase">
        Vigía
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/settings" className="px-1 text-sm text-muted transition-colors hover:text-ink">
          {t("settings")}
        </Link>
        <ThemeSwitcher />
        <LanguageSwitcher />
      </div>
    </header>
  );
}
