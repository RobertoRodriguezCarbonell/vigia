import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SiteHeader } from "@/components/site-header";
import { requireAdmin } from "@/lib/auth";
import { readDefaultLocale } from "@/lib/settings";
import { SettingsForm } from "./settings-form";

// Always rendered per request: it shows what is saved right now.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Settings");
  return { title: t("title") };
}

export default async function SettingsPage() {
  await requireAdmin();
  const [t, defaultLocale] = await Promise.all([getTranslations("Settings"), readDefaultLocale()]);

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col px-6 py-8">
      <SiteHeader />
      <main className="flex flex-col gap-8 py-12">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="text-muted">{t("intro")}</p>
        </div>
        <SettingsForm defaultLocale={defaultLocale} />
      </main>
    </div>
  );
}
