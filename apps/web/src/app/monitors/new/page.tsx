import {
  MAX_INTERVAL_SECONDS,
  MAX_TIMEOUT_SECONDS,
  MIN_INTERVAL_SECONDS,
  MIN_TIMEOUT_SECONDS,
  monitorDefaults,
} from "@vigia/engine";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SiteHeader } from "@/components/site-header";
import { MonitorForm } from "./monitor-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("NewMonitor");
  return { title: t("title") };
}

export default async function NewMonitorPage() {
  const t = await getTranslations("NewMonitor");

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col px-6 py-8">
      <SiteHeader />
      <main className="flex flex-col gap-8 py-12">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="text-muted">{t("intro")}</p>
        </div>
        <MonitorForm
          defaults={{
            intervalSeconds: String(monitorDefaults.intervalSeconds),
            timeoutSeconds: String(monitorDefaults.timeoutSeconds),
            acceptedStatusCodes: monitorDefaults.acceptedStatusCodes,
          }}
          limits={{
            minIntervalSeconds: MIN_INTERVAL_SECONDS,
            maxIntervalSeconds: MAX_INTERVAL_SECONDS,
            minTimeoutSeconds: MIN_TIMEOUT_SECONDS,
            maxTimeoutSeconds: MAX_TIMEOUT_SECONDS,
          }}
        />
      </main>
    </div>
  );
}
