import {
  getStatusPageSettings,
  listMonitors,
  MAX_LOGO_BYTES,
  MAX_PUBLIC_NAME_LENGTH,
  MAX_STATUS_PAGE_NAME_LENGTH,
  type StatusPageSettings,
} from "@vigia/engine";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { SiteHeader } from "@/components/site-header";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import type { MonitorOption } from "../../notifications/monitor-checkboxes";
import { LogoForm } from "./logo-form";
import { StatusPageForm } from "./status-page-form";

// Always rendered per request: it shows what is saved right now.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("StatusPageSettings");
  return { title: t("title") };
}

/** What is saved about the status page and the monitors there are to choose from, or null when the database cannot say. */
async function readSetup(): Promise<{
  settings: StatusPageSettings;
  monitors: MonitorOption[];
} | null> {
  const db = getDb();
  if (!db) return null;
  try {
    const [settings, monitors] = await Promise.all([getStatusPageSettings(db), listMonitors(db)]);
    return { settings, monitors: monitors.map(({ id, name }) => ({ id, name })) };
  } catch (error) {
    console.error("Could not read the status page settings:", error);
    return null;
  }
}

export default async function StatusPageSettingsPage() {
  await requireAdmin();
  const [t, setup] = await Promise.all([getTranslations("StatusPageSettings"), readSetup()]);

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col px-6 py-8">
      <SiteHeader />
      <main className="flex flex-col gap-8 py-12">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="text-muted">{t("intro")}</p>
        </div>
        {setup ? (
          <>
            <p className="flex items-start gap-3 rounded-md border border-line p-4">
              <span
                aria-hidden
                className={`mt-2 size-2 shrink-0 rounded-full ${setup.settings.enabled ? "bg-up" : "border border-muted"}`}
              />
              <span>
                {setup.settings.enabled
                  ? t.rich("state.on", {
                      link: () => (
                        <Link href="/status" className="font-mono underline">
                          /status
                        </Link>
                      ),
                    })
                  : t("state.off")}
              </span>
            </p>
            <StatusPageForm
              enabled={setup.settings.enabled}
              name={setup.settings.name}
              monitorIds={setup.settings.monitorIds}
              publicNames={setup.settings.publicNames}
              namedAfterAddress={setup.settings.namedAfterAddress}
              monitors={setup.monitors}
              maxNameLength={MAX_STATUS_PAGE_NAME_LENGTH}
              maxPublicNameLength={MAX_PUBLIC_NAME_LENGTH}
            />
            <section className="flex flex-col gap-6 border-t border-line pt-8">
              <h2 className="text-xl font-semibold tracking-tight">{t("logo.title")}</h2>
              <LogoForm logoVersion={setup.settings.logoVersion} maxLogoBytes={MAX_LOGO_BYTES} />
            </section>
          </>
        ) : (
          <p role="alert" className="text-down">
            {t("unreachable")}
          </p>
        )}
      </main>
    </div>
  );
}
