import { monitorDefaults } from "@vigia/engine";
import { listChannels } from "@vigia/notify";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SiteHeader } from "@/components/site-header";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { monitorLimits } from "../limits";
import { addMonitor } from "./actions";
import { MonitorForm } from "./monitor-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("NewMonitor");
  return { title: t("title") };
}

// Always rendered per request: it lists the channels that exist right now.
export const dynamic = "force-dynamic";

/** The channels a new monitor can use. None when they cannot be read: the monitor can still be added. */
async function readChannels(): Promise<{ id: string; name: string }[]> {
  const db = getDb();
  if (!db) return [];
  try {
    return (await listChannels(db)).map(({ id, name }) => ({ id, name }));
  } catch (error) {
    console.error("Could not read the notification channels:", error);
    return [];
  }
}

export default async function NewMonitorPage() {
  await requireAdmin();
  const [t, channels] = await Promise.all([getTranslations("NewMonitor"), readChannels()]);

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col px-6 py-8">
      <SiteHeader />
      <main className="flex flex-col gap-8 py-12">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="text-muted">{t("intro")}</p>
        </div>
        <MonitorForm
          action={addMonitor}
          channels={channels}
          values={{
            intervalSeconds: String(monitorDefaults.intervalSeconds),
            timeoutSeconds: String(monitorDefaults.timeoutSeconds),
            graceSeconds: String(monitorDefaults.graceSeconds),
            recordType: "A",
            acceptedStatusCodes: monitorDefaults.acceptedStatusCodes,
            retries: String(monitorDefaults.retries),
            certExpiryDays: String(monitorDefaults.certExpiryDays),
          }}
          limits={monitorLimits}
          submitLabel={t("submit")}
          submittingLabel={t("submitting")}
          cancelHref="/"
        />
      </main>
    </div>
  );
}
