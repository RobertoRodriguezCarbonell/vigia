import {
  effectiveInterval,
  getEngineStatus,
  listMonitors,
  listUptime,
  type Monitor,
  type Uptime,
  uptimePeriods,
} from "@vigia/engine";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { AutoRefresh } from "@/components/auto-refresh";
import { SiteHeader } from "@/components/site-header";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { intervalUnit, largestUnit, roundDownAvailability } from "@/lib/figures";

// Always rendered per request: it shows live status.
export const dynamic = "force-dynamic";

const REFRESH_EVERY_MS = 5_000;

type Installation =
  | { database: "unreachable" }
  | {
      database: "connected";
      lastTickAt: Date | null;
      cadenceSeconds: number | null;
      monitors: Monitor[];
      uptime: Map<string, Uptime>;
      now: Date;
    };

async function readInstallation(): Promise<Installation> {
  const db = getDb();
  if (!db) return { database: "unreachable" };
  try {
    const now = new Date();
    const [{ lastTickAt, cadenceSeconds }, monitors, uptime] = await Promise.all([
      getEngineStatus(db),
      listMonitors(db),
      listUptime(db, { now }),
    ]);
    return { database: "connected", lastTickAt, cadenceSeconds, monitors, uptime, now };
  } catch (error) {
    console.error("Could not read the installation status:", error);
    return { database: "unreachable" };
  }
}

export default async function DashboardPage() {
  await requireAdmin();
  const [t, tInterval, format, installation] = await Promise.all([
    getTranslations("Dashboard"),
    getTranslations("Interval"),
    getFormatter(),
    readInstallation(),
  ]);
  const connected = installation.database === "connected";
  const lastTickAt = connected ? installation.lastTickAt : null;
  const every = (seconds: number) => {
    const { unit, count } = intervalUnit(seconds);
    return tInterval(unit, { count });
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-2xl flex-col px-6 py-8">
      <AutoRefresh everyMs={REFRESH_EVERY_MS} />
      <SiteHeader />

      <main className="flex flex-1 flex-col gap-8 py-12">
        <div className="flex items-end justify-between gap-6">
          <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
          {connected && (
            <Link
              href="/monitors/new"
              className="rounded-md bg-ink px-4 py-2 text-sm font-medium text-paper"
            >
              {t("addMonitor")}
            </Link>
          )}
        </div>

        {!connected && (
          <Notice tone="down" title={t("databaseUnreachable")} help={t("databaseHelp")} />
        )}
        {connected && !lastTickAt && (
          <Notice tone="pending" title={t("engineNeverRan")} help={t("engineHelp")} />
        )}

        {connected && installation.monitors.length === 0 && (
          <p className="border-y border-line py-10 text-center text-muted">{t("empty")}</p>
        )}
        {connected && installation.monitors.length > 0 && (
          <ul className="divide-y divide-line border-y border-line">
            {installation.monitors.map((monitor) => {
              const uptime = installation.uptime.get(monitor.id);
              const outageFree =
                uptime?.noOutageSince &&
                largestUnit(installation.now.getTime() - uptime.noOutageSince.getTime());
              const checked = effectiveInterval(
                monitor.intervalSeconds,
                installation.cadenceSeconds,
              );
              return (
                <li key={monitor.id} className="flex flex-col gap-3 py-4">
                  <div className="flex items-center justify-between gap-6">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate font-medium">{monitor.name}</span>
                      <span className="truncate font-mono text-sm text-muted">{monitor.url}</span>
                      {monitor.status !== "paused" &&
                        (checked.slower ? (
                          <span className="text-sm text-degraded">
                            {t("checkedEverySlower", {
                              effective: every(checked.seconds),
                              configured: every(monitor.intervalSeconds),
                            })}{" "}
                            <Link href="/settings#engine" className="underline">
                              {t("whySlower")}
                            </Link>
                          </span>
                        ) : (
                          <span className="text-sm text-muted">
                            {t("checkedEvery", { interval: every(checked.seconds) })}
                          </span>
                        ))}
                      <Link
                        href={`/monitors/${monitor.id}/channels`}
                        className="self-start text-sm text-muted underline transition-colors hover:text-ink"
                      >
                        {t("notifications")}
                      </Link>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-0.5 text-right">
                      <span className="flex items-center gap-2 font-medium">
                        <span
                          aria-hidden
                          className={`size-2 rounded-full ${toneClass[monitor.status]}`}
                        />
                        {t(`status.${monitor.status}`)}
                      </span>
                      <span className="text-sm text-muted">
                        {monitor.lastCheckedAt
                          ? [
                              monitor.lastMessage,
                              monitor.lastLatencyMs !== null &&
                                t("latency", { ms: monitor.lastLatencyMs }),
                              format.relativeTime(monitor.lastCheckedAt),
                            ]
                              .filter(Boolean)
                              .join(" · ")
                          : t("firstCheckSoon")}
                      </span>
                      {outageFree && (
                        <span className="text-sm text-muted">
                          {t("withoutOutage", {
                            duration: t(`duration.${outageFree.unit}`, {
                              count: outageFree.count,
                            }),
                          })}
                        </span>
                      )}
                    </div>
                  </div>
                  {uptime && (
                    <dl
                      aria-label={t("availability.label")}
                      className="grid grid-cols-4 gap-4 text-sm"
                    >
                      {uptimePeriods.map((period) => {
                        const share = uptime.availability[period];
                        return (
                          <div key={period} className="flex flex-col gap-0.5">
                            <dt className="text-muted">{t(`availability.${period}`)}</dt>
                            <dd className="font-mono tabular-nums">
                              {share === null ? (
                                <>
                                  <span aria-hidden className="text-muted">
                                    —
                                  </span>
                                  <span className="sr-only">{t("availability.noData")}</span>
                                </>
                              ) : (
                                format.number(roundDownAvailability(share), {
                                  style: "percent",
                                  maximumFractionDigits: 2,
                                })
                              )}
                            </dd>
                          </div>
                        );
                      })}
                    </dl>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </main>

      {lastTickAt && (
        <footer className="text-sm text-muted">
          {t("engineLastRan", { when: format.relativeTime(lastTickAt) })}
        </footer>
      )}
    </div>
  );
}

// Paused is a hollow dot: nothing is being watched.
const toneClass = {
  pending: "bg-pending",
  up: "bg-up",
  degraded: "bg-degraded",
  down: "bg-down",
  paused: "border border-muted",
} as const;

function Notice(props: { tone: keyof typeof toneClass; title: string; help: string }) {
  return (
    <div className="flex items-start gap-3 rounded-md border border-line p-4">
      <span aria-hidden className={`mt-2 size-2 rounded-full ${toneClass[props.tone]}`} />
      <div className="flex flex-col gap-1">
        <span className="font-medium">{props.title}</span>
        <span className="text-sm text-muted">{props.help}</span>
      </div>
    </div>
  );
}
