import { getPublicStatus, type PublicService, type PublicStatus } from "@vigia/engine";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { AutoRefresh } from "@/components/auto-refresh";
import { LanguageSwitcher } from "@/components/language-switcher";
import { LocalTime } from "@/components/local-time";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { getDb } from "@/lib/db";
import { largestUnit, roundDownAvailability } from "@/lib/figures";
import { dayAvailability, dayTone, overallOf } from "@/lib/status-bars";

// Always rendered per request: it shows live status.
export const dynamic = "force-dynamic";

const REFRESH_EVERY_MS = 60_000;

/** What the page shows now. Null when it is off, or when the database cannot say: either way there is no page. */
async function readStatus(now: Date): Promise<PublicStatus | null> {
  const db = getDb();
  if (!db) return null;
  try {
    return await getPublicStatus(db, { now });
  } catch (error) {
    console.error("Could not read the status page:", error);
    return null;
  }
}

export async function generateMetadata(): Promise<Metadata> {
  const [t, status] = await Promise.all([getTranslations("StatusPage"), readStatus(new Date())]);
  // An address that answers "not found" should not name the page it would have shown.
  if (!status) return {};
  return { title: status.name || t("fallbackName"), description: t("fallbackName") };
}

// Paused is a hollow dot: nothing is being watched.
const statusDot = {
  pending: "bg-pending",
  up: "bg-up",
  degraded: "bg-degraded",
  down: "bg-down",
  paused: "border border-muted",
} as const;

const overallDot = { up: "bg-up", degraded: "bg-degraded", down: "bg-down", noData: "bg-pending" };

const dayColour = {
  none: "bg-line",
  up: "bg-up",
  partial: "bg-degraded",
  down: "bg-down",
} as const;

/**
 * The public status page: how each chosen service is doing, its last 90 days
 * and the recent outages. Anyone can open it; it only reads, and it shows
 * neither addresses nor what the checks said.
 */
export default async function StatusPage() {
  const now = new Date();
  const [t, status] = await Promise.all([getTranslations("StatusPage"), readStatus(now)]);
  if (!status) notFound();

  const overall = overallOf(status.services.map((service) => service.status));
  const lasted = (seconds: number) => {
    const { unit, count } = largestUnit(seconds * 1000);
    return t(`duration.${unit}`, { count });
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-2xl flex-col px-6 py-8">
      <AutoRefresh everyMs={REFRESH_EVERY_MS} />
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 items-center gap-3">
          {status.logoVersion && (
            // biome-ignore lint/performance/noImgElement: it comes from the database, at whatever size it was uploaded.
            <img
              src={`/status/logo?v=${status.logoVersion}`}
              alt=""
              className="h-8 w-auto max-w-32 object-contain"
            />
          )}
          <span className="truncate font-medium">{status.name || t("fallbackName")}</span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <ThemeSwitcher />
          <LanguageSwitcher />
        </div>
      </header>

      <main className="flex flex-col gap-10 py-12">
        <h1 className="flex items-center gap-3 text-3xl font-semibold tracking-tight">
          <span
            aria-hidden
            className={`size-3 shrink-0 rounded-full ${overallDot[overall.tone]}`}
          />
          {status.services.length === 0
            ? t("noServices")
            : t(`overall.${overall.tone}`, { count: overall.count })}
        </h1>

        {status.services.length > 0 && (
          <section className="flex flex-col gap-4">
            <ul className="divide-y divide-line border-y border-line">
              {status.services.map((service) => (
                <Service key={service.id} service={service} />
              ))}
            </ul>
            <ul
              aria-label={t("legend.label")}
              className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted"
            >
              {(["up", "partial", "down", "none"] as const).map((tone) => (
                <li key={tone} className="flex items-center gap-2">
                  <span aria-hidden className={`size-2.5 rounded-sm ${dayColour[tone]}`} />
                  {t(`legend.${tone}`)}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="flex flex-col gap-4">
          <h2 className="text-xl font-semibold tracking-tight">{t("incidents.title")}</h2>
          {status.incidents.length === 0 ? (
            <p className="text-muted">{t("incidents.empty")}</p>
          ) : (
            <ul className="divide-y divide-line border-y border-line">
              {status.incidents.map((incident) => (
                <li
                  key={`${incident.service} ${incident.startedAt.toISOString()}`}
                  className="flex items-start gap-3 py-3"
                >
                  {/* A resolved incident is a hollow dot: nothing is wrong any more. */}
                  <span
                    aria-hidden
                    className={`mt-2 size-2 shrink-0 rounded-full ${incident.resolvedAt ? "border border-muted" : "bg-down"}`}
                  />
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="font-medium break-words">
                      {incident.resolvedAt
                        ? t("incidents.resolved", {
                            service: incident.service,
                            duration: lasted(incident.durationSeconds ?? 0),
                          })
                        : t("incidents.ongoing", { service: incident.service })}
                    </span>
                    <span className="text-sm text-muted">
                      {incident.resolvedAt ? (
                        <LocalTime at={incident.startedAt.toISOString()} />
                      ) : (
                        t.rich("incidents.since", {
                          time: () => <LocalTime at={incident.startedAt.toISOString()} />,
                        })
                      )}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      <footer className="mt-auto flex flex-wrap justify-between gap-x-6 gap-y-1 border-t border-line pt-6 text-sm text-muted">
        <span>{t.rich("updated", { time: () => <LocalTime at={now.toISOString()} /> })}</span>
        <span>{t("poweredBy")}</span>
      </footer>
    </div>
  );
}

/** One service: its name, how it is doing now, and a bar for each of its last 90 days. */
async function Service({ service }: { service: PublicService }) {
  const [t, format] = await Promise.all([getTranslations("StatusPage"), getFormatter()]);
  const percent = (share: number) =>
    format.number(roundDownAvailability(share), { style: "percent", maximumFractionDigits: 2 });
  const dateOf = (day: string) =>
    format.dateTime(new Date(`${day}T00:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });
  const summary =
    service.availability === null
      ? t("bars.summaryNoData")
      : t("bars.summary", { percent: percent(service.availability) });

  return (
    <li className="flex flex-col gap-3 py-5">
      <div className="flex items-center justify-between gap-6">
        <span className="min-w-0 font-medium break-words">{service.name}</span>
        <span className="flex shrink-0 items-center gap-2 text-sm">
          <span aria-hidden className={`size-2 rounded-full ${statusDot[service.status]}`} />
          {t(`status.${service.status}`)}
        </span>
      </div>
      {/* One picture for a screen reader, with what it adds up to; a bar per day for everyone else. */}
      <div role="img" aria-label={summary} className="flex h-8 gap-px">
        {service.days.map((day) => {
          const share = dayAvailability(day);
          return (
            <span
              key={day.day}
              data-tone={dayTone(day)}
              title={
                share === null
                  ? t("bars.dayNoData", { date: dateOf(day.day) })
                  : t("bars.day", { date: dateOf(day.day), percent: percent(share) })
              }
              className={`min-w-0 flex-1 rounded-sm ${dayColour[dayTone(day)]}`}
            />
          );
        })}
      </div>
      <div aria-hidden className="flex justify-between gap-4 text-sm text-muted">
        <span>{t("bars.from")}</span>
        {service.availability !== null && (
          <span>{t("bars.availability", { percent: percent(service.availability) })}</span>
        )}
        <span>{t("bars.to")}</span>
      </div>
    </li>
  );
}
