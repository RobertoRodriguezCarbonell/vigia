import { MAX_RETENTION_DAYS, MIN_RETENTION_DAYS } from "@vigia/engine";
import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { SiteHeader } from "@/components/site-header";
import { requireAdmin } from "@/lib/auth";
import { intervalUnit } from "@/lib/figures";
import { readDefaultLocale, readEngineReport, readRetentionDays } from "@/lib/settings";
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
  const [t, tInterval, format, defaultLocale, retentionDays, engine] = await Promise.all([
    getTranslations("Settings"),
    getTranslations("Interval"),
    getFormatter(),
    readDefaultLocale(),
    readRetentionDays(),
    readEngineReport(),
  ]);
  const every = (seconds: number) => {
    const { unit, count } = intervalUnit(seconds);
    return tInterval(unit, { count });
  };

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
        <section id="engine" className="flex scroll-mt-8 flex-col gap-6 border-t border-line pt-8">
          <div className="flex flex-col gap-2">
            <h2 className="text-xl font-semibold tracking-tight">{t("engine.title")}</h2>
            <p className="text-muted">{t("engine.intro")}</p>
          </div>
          {engine ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3">
              <dt className="text-muted">{t("engine.lastTick")}</dt>
              <dd>
                {engine.lastTickAt ? format.relativeTime(engine.lastTickAt) : t("engine.never")}
              </dd>
              <dt className="text-muted">{t("engine.cadence")}</dt>
              <dd>
                {engine.cadenceSeconds === null
                  ? t("engine.cadenceUnknown")
                  : t("engine.cadenceValue", { interval: every(engine.cadenceSeconds) })}
              </dd>
              <dt className="text-muted">{t("engine.endpoint")}</dt>
              <dd>{t(engine.tickEndpointOn ? "engine.endpointOn" : "engine.endpointOff")}</dd>
            </dl>
          ) : (
            <p className="text-muted">{t("engine.unreachable")}</p>
          )}
          {engine && engine.slowerMonitors > 0 && engine.cadenceSeconds !== null && (
            <div className="flex items-start gap-3 rounded-md border border-line p-4">
              <span aria-hidden className="mt-2 size-2 shrink-0 rounded-full bg-degraded" />
              <span>
                {t("engine.slower", {
                  count: engine.slowerMonitors,
                  interval: every(engine.cadenceSeconds),
                })}
              </span>
            </div>
          )}
          <div className="flex flex-col gap-2">
            <h3 className="font-medium">{t("engine.improveTitle")}</h3>
            <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted">
              <li>{t("engine.improveWorker")}</li>
              <li>{t("engine.improveTrigger")}</li>
              <li>{t("engine.improveCoexist")}</li>
            </ul>
          </div>
        </section>
      </main>
    </div>
  );
}
