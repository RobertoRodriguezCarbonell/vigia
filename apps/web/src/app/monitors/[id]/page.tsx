import {
  type Check,
  effectiveInterval,
  getEngineStatus,
  getMonitor,
  type HeartbeatMonitor,
  type Incident,
  listLatestChecks,
  listLatestIncidents,
  listResponseTimes,
  listUptime,
  type Monitor,
  type ResponseTimePoint,
  type ResponseTimeRange,
  responseTimeRanges,
  type Uptime,
} from "@vigia/engine";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { AutoRefresh } from "@/components/auto-refresh";
import { AvailabilityFigures } from "@/components/availability-figures";
import { LocalTime } from "@/components/local-time";
import { SiteHeader } from "@/components/site-header";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { intervalUnit, largestUnit } from "@/lib/figures";
import { originOf } from "@/lib/origin";
import { MonitorActions } from "./monitor-actions";
import { ResponseTimeChart } from "./response-time-chart";

// Always rendered per request: it shows live status.
export const dynamic = "force-dynamic";

const REFRESH_EVERY_MS = 10_000;
const LATEST_INCIDENTS = 10;
const LATEST_CHECKS = 20;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("MonitorDetail");
  return { title: t("title") };
}

type Detail = {
  monitor: Monitor;
  uptime: Uptime | undefined;
  cadenceSeconds: number | null;
  points: ResponseTimePoint[];
  incidents: Incident[];
  checks: Check[];
  now: Date;
};

/** Everything the page shows: null when there is no such monitor, "unreachable" when the database cannot say. */
async function readDetail(
  monitorId: string,
  range: ResponseTimeRange,
): Promise<Detail | null | "unreachable"> {
  const db = getDb();
  if (!db) return "unreachable";
  try {
    const monitor = await getMonitor(db, monitorId);
    if (!monitor) return null;
    const now = new Date();
    const [uptime, engine, points, incidents, checks] = await Promise.all([
      listUptime(db, { now }),
      getEngineStatus(db),
      listResponseTimes(db, monitorId, { range, now }),
      listLatestIncidents(db, monitorId, LATEST_INCIDENTS),
      listLatestChecks(db, monitorId, LATEST_CHECKS),
    ]);
    return {
      monitor,
      uptime: uptime.get(monitorId),
      cadenceSeconds: engine.cadenceSeconds,
      points,
      incidents,
      checks,
      now,
    };
  } catch (error) {
    console.error("Could not read the monitor:", error);
    return "unreachable";
  }
}

const isRange = (text: string | undefined): text is ResponseTimeRange =>
  responseTimeRanges.includes(text as ResponseTimeRange);

export default async function MonitorPage(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ range?: string }>;
}) {
  await requireAdmin();
  const [{ id }, query] = await Promise.all([props.params, props.searchParams]);
  const range = isRange(query.range) ? query.range : "24h";
  const [t, tDashboard, tInterval, detail] = await Promise.all([
    getTranslations("MonitorDetail"),
    getTranslations("Dashboard"),
    getTranslations("Interval"),
    readDetail(id, range),
  ]);
  if (!detail) notFound();

  const every = (seconds: number) => {
    const { unit, count } = intervalUnit(seconds);
    return tInterval(unit, { count });
  };
  const lasted = (seconds: number) => {
    const { unit, count } = largestUnit(seconds * 1000);
    return tDashboard(`duration.${unit}`, { count });
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-2xl flex-col px-6 py-8">
      <AutoRefresh everyMs={REFRESH_EVERY_MS} />
      <SiteHeader />
      <main className="flex flex-col gap-10 py-12">
        <Link href="/" className="self-start text-sm text-muted hover:text-ink">
          {t("back")}
        </Link>

        {detail === "unreachable" ? (
          <p role="alert" className="text-down">
            {t("unreachable")}
          </p>
        ) : (
          <>
            <Summary detail={detail} every={every} />

            {detail.monitor.type === "heartbeat" && (
              <HowToCall
                monitor={detail.monitor}
                origin={originOf(await headers())}
                every={every}
              />
            )}

            {detail.uptime && (
              <section className="flex flex-col gap-4">
                <h2 className="text-xl font-semibold tracking-tight">{t("availabilityTitle")}</h2>
                <AvailabilityFigures availability={detail.uptime.availability} />
              </section>
            )}

            {/* A heartbeat is a call that arrived: there is no answer to time. */}
            {detail.monitor.type !== "heartbeat" && (
              <section className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <h2 className="text-xl font-semibold tracking-tight">{t("chart.title")}</h2>
                  <nav aria-label={t("chart.rangeLabel")} className="flex gap-1 text-sm">
                    {responseTimeRanges.map((each) => (
                      <Link
                        key={each}
                        href={each === "24h" ? `/monitors/${id}` : `/monitors/${id}?range=${each}`}
                        aria-current={each === range ? "true" : undefined}
                        className="rounded-md px-3 py-1 text-muted transition-colors hover:text-ink aria-[current]:bg-ink aria-[current]:text-paper"
                      >
                        {t(`chart.range.${each}`)}
                      </Link>
                    ))}
                  </nav>
                </div>
                <ResponseTimeChart
                  range={range}
                  slowThresholdMs={detail.monitor.slowThresholdMs}
                  points={detail.points.map((point) => ({
                    ...point,
                    from: point.from.toISOString(),
                  }))}
                />
              </section>
            )}

            <section className="flex flex-col gap-4">
              <h2 className="text-xl font-semibold tracking-tight">{t("incidents.title")}</h2>
              {detail.incidents.length === 0 ? (
                <p className="text-muted">{t("incidents.empty")}</p>
              ) : (
                <ul className="divide-y divide-line border-y border-line">
                  {detail.incidents.map((incident) => (
                    <li
                      key={incident.startedAt.toISOString()}
                      className="flex items-start justify-between gap-6 py-3"
                    >
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="font-medium">
                          <LocalTime at={incident.startedAt.toISOString()} />
                        </span>
                        <span className="text-sm break-words text-muted">{incident.reason}</span>
                      </div>
                      <span
                        className={`shrink-0 text-sm ${incident.resolvedAt ? "text-muted" : "font-medium text-down"}`}
                      >
                        {incident.durationSeconds === null
                          ? t("incidents.ongoing")
                          : t("incidents.lasted", { duration: lasted(incident.durationSeconds) })}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {detail.incidents.length === LATEST_INCIDENTS && (
                <p className="text-sm text-muted">
                  {t("incidents.more", { count: LATEST_INCIDENTS })}
                </p>
              )}
            </section>

            <section className="flex flex-col gap-4">
              <h2 className="text-xl font-semibold tracking-tight">{t("checks.title")}</h2>
              {detail.checks.length === 0 ? (
                <p className="text-muted">{t("checks.empty")}</p>
              ) : (
                <ul className="divide-y divide-line border-y border-line">
                  {detail.checks.map((check) => (
                    <li
                      key={check.checkedAt.toISOString()}
                      className="flex items-start justify-between gap-6 py-3"
                    >
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="flex items-center gap-2 font-medium">
                          <span
                            aria-hidden
                            className={`size-2 shrink-0 rounded-full ${toneClass[check.status]}`}
                          />
                          {tDashboard(`status.${check.status}`)}
                        </span>
                        <span className="text-sm break-words text-muted">{check.message}</span>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-0.5 text-right text-sm text-muted">
                        <LocalTime at={check.checkedAt.toISOString()} />
                        {check.latencyMs !== null && (
                          <span className="font-mono tabular-nums">
                            {tDashboard("latency", { ms: check.latencyMs })}
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}

/** The address a heartbeat monitor's job has to call, and ways to call it that can be copied. */
async function HowToCall(props: {
  monitor: HeartbeatMonitor;
  origin: string;
  every: (seconds: number) => string;
}) {
  const t = await getTranslations("MonitorDetail.heartbeat");
  const { monitor } = props;
  const url = `${props.origin}/api/heartbeat/${monitor.token}`;
  // Quiet unless it fails, and patient with a network that blinks.
  const call = `curl -fsS -m 10 --retry 3 ${url}`;
  const examples = [
    { label: t("address"), text: url },
    { label: t("script"), text: call },
    // Only when the job ends well: a backup that failed must not say it ran.
    { label: t("cron"), text: `0 3 * * * /usr/local/bin/backup.sh && ${call}` },
  ];
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-xl font-semibold tracking-tight">{t("title")}</h2>
      <p className="text-muted">{t("intro")}</p>
      <dl className="flex flex-col gap-4">
        {examples.map((example) => (
          <div key={example.label} className="flex flex-col gap-1.5">
            <dt className="text-sm font-medium">{example.label}</dt>
            <dd>
              <pre className="overflow-x-auto rounded-md border border-line px-3 py-2 font-mono text-sm">
                <code>{example.text}</code>
              </pre>
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-muted">
        {t("window", {
          interval: props.every(monitor.intervalSeconds),
          graceSeconds: monitor.graceSeconds,
        })}{" "}
        {t("secret")}
      </p>
    </section>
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

/** The monitor's name, where it points, how it is doing now, and what can be done to it. */
async function Summary(summary: { detail: Detail; every: (seconds: number) => string }) {
  const [t, tDashboard, format] = await Promise.all([
    getTranslations("MonitorDetail"),
    getTranslations("Dashboard"),
    getFormatter(),
  ]);
  const { monitor, cadenceSeconds } = summary.detail;
  const checked = effectiveInterval(monitor.intervalSeconds, cadenceSeconds);
  const paused = monitor.status === "paused";
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-3xl font-semibold tracking-tight break-words">{monitor.name}</h1>
        {monitor.type !== "heartbeat" && (
          <span className="font-mono text-sm break-all text-muted">{monitor.address}</span>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <span className="flex items-center gap-2 text-lg font-medium">
          <span aria-hidden className={`size-2.5 rounded-full ${toneClass[monitor.status]}`} />
          {tDashboard(`status.${monitor.status}`)}
        </span>
        <span className="text-sm text-muted">
          {monitor.lastCheckedAt
            ? [
                monitor.lastMessage,
                monitor.lastLatencyMs !== null &&
                  tDashboard("latency", { ms: monitor.lastLatencyMs }),
                format.relativeTime(monitor.lastCheckedAt),
              ]
                .filter(Boolean)
                .join(" · ")
            : tDashboard(monitor.type === "heartbeat" ? "firstCallPending" : "firstCheckSoon")}
        </span>
        {!paused &&
          (monitor.type === "heartbeat" ? (
            <span className="text-sm text-muted">
              {tDashboard("expectedEvery", { interval: summary.every(monitor.intervalSeconds) })}
            </span>
          ) : checked.slower ? (
            <span className="text-sm text-degraded">
              {tDashboard("checkedEverySlower", {
                effective: summary.every(checked.seconds),
                configured: summary.every(monitor.intervalSeconds),
              })}{" "}
              <Link href="/settings#engine" className="underline">
                {tDashboard("whySlower")}
              </Link>
            </span>
          ) : (
            <span className="text-sm text-muted">
              {tDashboard("checkedEvery", { interval: summary.every(checked.seconds) })}
            </span>
          ))}
      </div>

      {paused && (
        <p className="rounded-md border border-line p-4 text-sm text-muted">{t("paused")}</p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Link
          href={`/monitors/${monitor.id}/edit`}
          className="rounded-md bg-ink px-3 py-1.5 text-sm font-medium text-paper"
        >
          {t("edit")}
        </Link>
        <Link
          href={`/monitors/${monitor.id}/channels`}
          className="rounded-md border border-line px-3 py-1.5 text-sm font-medium"
        >
          {t("notifications")}
        </Link>
        <MonitorActions monitorId={monitor.id} name={monitor.name} paused={paused} />
      </div>
    </div>
  );
}
