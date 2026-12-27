import { type IncidentHistory, listIncidentHistory, type MonitorIncident } from "@vigia/engine";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AutoRefresh } from "@/components/auto-refresh";
import { LocalTime } from "@/components/local-time";
import { SiteHeader } from "@/components/site-header";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { largestUnit } from "@/lib/figures";
import { pageNumber } from "@/lib/paging";

// Always rendered per request: an incident may have opened or closed a moment ago.
export const dynamic = "force-dynamic";

const REFRESH_EVERY_MS = 10_000;
const PER_PAGE = 25;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Incidents");
  return { title: t("title") };
}

/** One page of the history as of now, or "unreachable" when the database cannot say. */
async function readHistory(
  page: number,
): Promise<{ history: IncidentHistory; now: Date } | "unreachable"> {
  const db = getDb();
  if (!db) return "unreachable";
  try {
    const history = await listIncidentHistory(db, {
      limit: PER_PAGE,
      offset: (page - 1) * PER_PAGE,
    });
    return { history, now: new Date() };
  } catch (error) {
    console.error("Could not read the incidents:", error);
    return "unreachable";
  }
}

const pageHref = (page: number) => (page === 1 ? "/incidents" : `/incidents?page=${page}`);

export default async function IncidentsPage(props: { searchParams: Promise<{ page?: string }> }) {
  await requireAdmin();
  const page = pageNumber((await props.searchParams).page);
  const [t, read] = await Promise.all([getTranslations("Incidents"), readHistory(page)]);

  return (
    <div className="mx-auto flex min-h-dvh max-w-2xl flex-col px-6 py-8">
      <AutoRefresh everyMs={REFRESH_EVERY_MS} />
      <SiteHeader />
      <main className="flex flex-col gap-10 py-12">
        <div className="flex flex-col gap-3">
          <Link href="/" className="self-start text-sm text-muted hover:text-ink">
            {t("back")}
          </Link>
          <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
        </div>

        {read === "unreachable" ? (
          <p role="alert" className="text-down">
            {t("unreachable")}
          </p>
        ) : (
          <History history={read.history} now={read.now} page={page} />
        )}
      </main>
    </div>
  );
}

async function History({
  history,
  now,
  page,
}: {
  history: IncidentHistory;
  now: Date;
  page: number;
}) {
  const t = await getTranslations("Incidents");
  const { open, resolved, more } = history;

  if (page === 1 && open.length === 0 && resolved.length === 0) {
    return <p className="text-muted">{t("empty")}</p>;
  }

  return (
    <>
      {open.length > 0 && (
        <section className="flex flex-col gap-4">
          <h2 className="text-xl font-semibold tracking-tight">
            {t("open.title", { count: open.length })}
          </h2>
          <ul className="divide-y divide-line border-y border-line">
            {open.map((incident) => (
              <IncidentRow key={incident.id} incident={incident} now={now} />
            ))}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-4">
        <h2 className="text-xl font-semibold tracking-tight">{t("resolved.title")}</h2>
        {resolved.length === 0 ? (
          <p className="text-muted">{t(page === 1 ? "resolved.empty" : "resolved.pastTheEnd")}</p>
        ) : (
          <ul className="divide-y divide-line border-y border-line">
            {resolved.map((incident) => (
              <IncidentRow key={incident.id} incident={incident} now={now} />
            ))}
          </ul>
        )}
        {(page > 1 || more) && (
          <nav aria-label={t("pages.label")} className="flex items-center justify-between text-sm">
            {page > 1 ? (
              <Link href={pageHref(page - 1)} className="text-muted hover:text-ink">
                {t("pages.newer")}
              </Link>
            ) : (
              <span />
            )}
            {more && (
              <Link href={pageHref(page + 1)} className="text-muted hover:text-ink">
                {t("pages.older")}
              </Link>
            )}
          </nav>
        )}
      </section>
    </>
  );
}

/** One incident: which monitor, why, since when, and whether it is over and how long it has lasted. */
async function IncidentRow({ incident, now }: { incident: MonitorIncident; now: Date }) {
  const [t, tDashboard] = await Promise.all([
    getTranslations("Incidents"),
    getTranslations("Dashboard"),
  ]);
  const isOpen = incident.resolvedAt === null;
  const lastedMs =
    incident.durationSeconds === null
      ? now.getTime() - incident.startedAt.getTime()
      : incident.durationSeconds * 1000;
  const { unit, count } = largestUnit(lastedMs);

  return (
    <li className="flex items-start justify-between gap-6 py-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-2 font-medium">
          {/* A resolved incident is a hollow dot: nothing is wrong any more. */}
          <span
            aria-hidden
            className={`size-2 shrink-0 rounded-full ${isOpen ? "bg-down" : "border border-muted"}`}
          />
          <Link
            href={`/monitors/${incident.monitorId}`}
            className="min-w-0 break-words underline-offset-4 hover:underline"
          >
            {incident.monitorName}
          </Link>
        </span>
        <span className="text-sm break-words text-muted">{incident.reason}</span>
        <span className="text-sm text-muted">
          {t.rich("started", {
            time: () => <LocalTime at={incident.startedAt.toISOString()} />,
          })}
        </span>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-0.5 text-right text-sm">
        <span className={isOpen ? "font-medium text-down" : "text-muted"}>
          {t(isOpen ? "open.label" : "resolved.label")}
        </span>
        <span className="text-muted">{tDashboard(`duration.${unit}`, { count })}</span>
      </div>
    </li>
  );
}
