import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { signOut } from "@/auth/actions";
import { getAccess } from "@/lib/auth";
import { LanguageSwitcher } from "./language-switcher";
import { ThemeSwitcher } from "./theme-switcher";

export async function SiteHeader() {
  const [t, access] = await Promise.all([getTranslations("Navigation"), getAccess()]);
  const signedIn = access.state === "signedIn";

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <Link href="/" className="font-mono text-sm tracking-widest uppercase">
        Vigía
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        {signedIn && (
          <Link
            href="/incidents"
            className="px-1 text-sm text-muted transition-colors hover:text-ink"
          >
            {t("incidents")}
          </Link>
        )}
        {signedIn && (
          <Link
            href="/notifications"
            className="px-1 text-sm text-muted transition-colors hover:text-ink"
          >
            {t("notifications")}
          </Link>
        )}
        {signedIn && (
          <Link
            href="/settings/status-page"
            className="px-1 text-sm text-muted transition-colors hover:text-ink"
          >
            {t("statusPage")}
          </Link>
        )}
        {signedIn && (
          <Link
            href="/settings"
            className="px-1 text-sm text-muted transition-colors hover:text-ink"
          >
            {t("settings")}
          </Link>
        )}
        {signedIn && (
          <form action={signOut}>
            <button
              type="submit"
              className="cursor-pointer px-1 text-sm text-muted transition-colors hover:text-ink"
            >
              {t("signOut")}
            </button>
          </form>
        )}
        <ThemeSwitcher />
        <LanguageSwitcher />
      </div>
    </header>
  );
}
