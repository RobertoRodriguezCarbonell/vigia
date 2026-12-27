import { listMonitors } from "@vigia/engine";
import { type Channel, listChannels, MAX_CHANNEL_NAME_LENGTH } from "@vigia/notify";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SiteHeader } from "@/components/site-header";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { ChannelCard } from "./channel-card";
import { ChannelForm } from "./channel-form";
import type { MonitorOption } from "./monitor-checkboxes";

// Always rendered per request: it shows what is saved right now.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Notifications");
  return { title: t("title") };
}

type Saved = { channels: Channel[]; monitors: MonitorOption[] };

async function readSaved(): Promise<Saved | null> {
  const db = getDb();
  if (!db) return null;
  try {
    const [channels, monitors] = await Promise.all([listChannels(db), listMonitors(db)]);
    return { channels, monitors: monitors.map(({ id, name }) => ({ id, name })) };
  } catch (error) {
    console.error("Could not read the notification channels:", error);
    return null;
  }
}

export default async function NotificationsPage() {
  await requireAdmin();
  const [t, saved] = await Promise.all([getTranslations("Notifications"), readSaved()]);

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col px-6 py-8">
      <SiteHeader />
      <main className="flex flex-col gap-10 py-12">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="text-muted">{t("intro")}</p>
        </div>

        {!saved && (
          <p role="alert" className="text-down">
            {t("unreachable")}
          </p>
        )}

        {saved && (
          <section className="flex flex-col gap-2">
            <h2 className="text-lg font-semibold">{t("channelsTitle")}</h2>
            {saved.channels.length === 0 ? (
              <p className="border-y border-line py-8 text-center text-muted">{t("empty")}</p>
            ) : (
              <ul className="divide-y divide-line border-y border-line">
                {saved.channels.map((channel) => (
                  <ChannelCard
                    // Remounted when what is saved changes, so the boxes show it.
                    key={`${channel.id}:${channel.monitorIds.join(",")}`}
                    channel={{
                      id: channel.id,
                      name: channel.name,
                      url: channel.config.url,
                      monitorIds: channel.monitorIds,
                    }}
                    monitors={saved.monitors}
                  />
                ))}
              </ul>
            )}
          </section>
        )}

        {saved && (
          <section className="flex flex-col gap-6">
            <div className="flex flex-col gap-2">
              <h2 className="text-lg font-semibold">{t("addTitle")}</h2>
              <p className="text-sm text-muted">{t("addIntro")}</p>
            </div>
            <ChannelForm monitors={saved.monitors} maxNameLength={MAX_CHANNEL_NAME_LENGTH} />
          </section>
        )}
      </main>
    </div>
  );
}
