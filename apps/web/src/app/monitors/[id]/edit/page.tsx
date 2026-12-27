import { getMonitor, type Monitor } from "@vigia/engine";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { SiteHeader } from "@/components/site-header";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { monitorLimits } from "../../limits";
import type { MonitorFormState } from "../../new/form-data";
import { MonitorForm } from "../../new/monitor-form";
import { saveMonitor } from "../actions";

// Always rendered per request: it shows what is saved right now.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("EditMonitor");
  return { title: t("title") };
}

/** The monitor to edit: null when there is none with that id, "unreachable" when the database cannot say. */
async function readMonitor(monitorId: string): Promise<Monitor | null | "unreachable"> {
  const db = getDb();
  if (!db) return "unreachable";
  try {
    return await getMonitor(db, monitorId);
  } catch (error) {
    console.error("Could not read the monitor:", error);
    return "unreachable";
  }
}

/** What the fields that say where to look start with. A connection string is never sent back: its field starts blank. */
function targetValues(monitor: Monitor): MonitorFormState["values"] {
  switch (monitor.type) {
    case "http":
      return {
        url: monitor.url,
        allowPrivate: monitor.allowPrivate ? "on" : "",
        // The password is never sent back: its field starts blank, and blank keeps it.
        username: monitor.username ?? "",
        acceptedStatusCodes: monitor.acceptedStatusCodes,
        expectedText: monitor.expectedText ?? "",
        certExpiryDays: String(monitor.certExpiryDays),
      };
    case "tcp":
      return { host: monitor.host, port: String(monitor.port) };
    case "postgres":
    case "redis":
      return {};
    case "dns":
      return {
        hostname: monitor.hostname,
        recordType: monitor.recordType,
        expectedValue: monitor.expectedValue,
      };
    case "heartbeat":
      return { graceSeconds: String(monitor.graceSeconds) };
  }
}

export default async function EditMonitorPage(props: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await props.params;
  const [t, monitor] = await Promise.all([getTranslations("EditMonitor"), readMonitor(id)]);
  if (!monitor) notFound();

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col px-6 py-8">
      <SiteHeader />
      <main className="flex flex-col gap-8 py-12">
        <div className="flex flex-col gap-2">
          <Link href={`/monitors/${id}`} className="self-start text-sm text-muted hover:text-ink">
            {t("back")}
          </Link>
          <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="text-muted">{t("intro")}</p>
        </div>
        {monitor === "unreachable" ? (
          <p role="alert" className="text-down">
            {t("unreachable")}
          </p>
        ) : (
          <MonitorForm
            action={saveMonitor.bind(null, id)}
            type={monitor.type}
            values={{
              ...targetValues(monitor),
              name: monitor.name,
              intervalSeconds: String(monitor.intervalSeconds),
              timeoutSeconds: String(monitor.timeoutSeconds),
              retries: String(monitor.retries),
              slowThresholdMs:
                monitor.slowThresholdMs === null ? "" : String(monitor.slowThresholdMs),
            }}
            limits={monitorLimits}
            submitLabel={t("save")}
            submittingLabel={t("saving")}
            cancelHref={`/monitors/${id}`}
          />
        )}
      </main>
    </div>
  );
}
