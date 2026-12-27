import { MAX_RETENTION_DAYS, MIN_RETENTION_DAYS } from "@vigia/engine";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SiteHeader } from "@/components/site-header";
import { requireAdmin } from "@/lib/auth";
import { readDefaultLocale, readRetentionDays } from "@/lib/settings";
import { RetentionForm } from "./retention-form";
import { SettingsForm } from "./settings-form";

// Always rendered per request: it shows what is saved right now.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Settings");
  return { title: t("title") };
}

export default async function SettingsPage() {
  await requireAdmin();
  const [t, defaultLocale, retentionDays] = await Promise.all([
    getTranslations("Settings"),
    readDefaultLocale(),
    readRetentionDays(),
  ]);

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col px-6 py-8">
      <SiteHeader />
      <main className="flex flex-col gap-8 py-12">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="text-muted">{t("intro")}</p>
        </div>
        <SettingsForm defaultLocale={defaultLocale} />
        <section className="flex flex-col gap-6 border-t border-line pt-8">
          <h2 className="text-xl font-semibold tracking-tight">{t("dataTitle")}</h2>
          <RetentionForm
            retentionDays={retentionDays}
            minRetentionDays={MIN_RETENTION_DAYS}
            maxRetentionDays={MAX_RETENTION_DAYS}
          />
        </section>
      </main>
    </div>
  );
}
