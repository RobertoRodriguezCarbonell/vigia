import { listMonitors } from "@vigia/engine";
import { listChannels } from "@vigia/notify";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { SiteHeader } from "@/components/site-header";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { ChannelsForm } from "./channels-form";

// Always rendered per request: it shows what is saved right now.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("MonitorChannels");
  return { title: t("title") };
}

type Saved = {
  monitor: { id: string; name: string } | null;
  channels: { id: string; name: string; monitorIds: string[] }[];
};

async function readSaved(monitorId: string): Promise<Saved | null> {
  const db = getDb();
  if (!db) return null;
  try {
    const [monitors, channels] = await Promise.all([listMonitors(db), listChannels(db)]);
    return { monitor: monitors.find((monitor) => monitor.id === monitorId) ?? null, channels };
  } catch (error) {
    console.error("Could not read the channels of the monitor:", error);
    return null;
  }
}

export default async function MonitorChannelsPage(props: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await props.params;
  const [t, saved] = await Promise.all([getTranslations("MonitorChannels"), readSaved(id)]);
  if (saved && !saved.monitor) notFound();
  const checked = (saved?.channels ?? [])
    .filter((channel) => channel.monitorIds.includes(id))
    .map((channel) => channel.id);

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col px-6 py-8">
      <SiteHeader />
      <main className="flex flex-col gap-8 py-12">
        <div className="flex flex-col gap-2">
          <Link href="/" className="text-sm text-muted hover:text-ink">
            {t("back")}
          </Link>
          <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
          {saved?.monitor && (
            <p className="text-muted">{t("intro", { monitor: saved.monitor.name })}</p>
          )}
        </div>

        {!saved && (
          <p role="alert" className="text-down">
            {t("unreachable")}
          </p>
        )}
        {saved && (
          <ChannelsForm
            // Remounted when what is saved changes, so the boxes show it.
            key={checked.join(",")}
            monitorId={id}
            channels={saved.channels.map(({ id: channelId, name }) => ({ id: channelId, name }))}
            checked={checked}
          />
        )}
      </main>
    </div>
  );
}
