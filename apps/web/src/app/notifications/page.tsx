import { listMonitors } from "@vigia/engine";
import {
  type Channel,
  listChannels,
  listRecentDeliveries,
  MAX_CHANNEL_NAME_LENGTH,
  MAX_EMAIL_RECIPIENTS,
  type RecentDelivery,
} from "@vigia/notify";
import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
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

/** How many of the latest notifications the page shows. */
const DELIVERIES_SHOWN = 30;

type Saved = { channels: Channel[]; monitors: MonitorOption[]; deliveries: RecentDelivery[] };

async function readSaved(): Promise<Saved | null> {
  const db = getDb();
  if (!db) return null;
  try {
    const [channels, monitors, deliveries] = await Promise.all([
      listChannels(db),
      listMonitors(db),
      listRecentDeliveries(db, { limit: DELIVERIES_SHOWN }),
    ]);
    return { channels, monitors: monitors.map(({ id, name }) => ({ id, name })), deliveries };
  } catch (error) {
    console.error("Could not read the notification channels:", error);
    return null;
  }
}

export default async function NotificationsPage() {
  await requireAdmin();
  const [t, format, saved] = await Promise.all([
    getTranslations("Notifications"),
    getFormatter(),
    readSaved(),
  ]);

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
                    channel={channel}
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
            <ChannelForm
              monitors={saved.monitors}
              maxNameLength={MAX_CHANNEL_NAME_LENGTH}
              maxRecipients={MAX_EMAIL_RECIPIENTS}
            />
          </section>
        )}

        {saved && (
          <section className="flex flex-col gap-2">
            <h2 className="text-lg font-semibold">{t("deliveries.title")}</h2>
            {saved.deliveries.length === 0 ? (
              <p className="border-y border-line py-8 text-center text-muted">
                {t("deliveries.empty")}
              </p>
            ) : (
              <ul className="divide-y divide-line border-y border-line">
                {saved.deliveries.map((delivery) => {
                  const outcome = outcomeOf(delivery);
                  return (
                    <li key={delivery.id} className="flex flex-col gap-1 py-4">
                      <div className="flex items-start justify-between gap-6">
                        <span className="min-w-0 truncate font-medium">
                          {t(`deliveries.event.${delivery.notification.event}`, {
                            monitor: delivery.notification.monitor.name,
                          })}
                        </span>
                        <span className="flex shrink-0 items-center gap-2 text-sm font-medium">
                          <span
                            aria-hidden
                            className={`size-2 rounded-full ${toneClass[outcome]}`}
                          />
                          {t(`deliveries.outcome.${outcome}`)}
                        </span>
                      </div>
                      <span className="text-sm text-muted">
                        {[delivery.channelName, format.relativeTime(delivery.createdAt)].join(
                          " · ",
                        )}
                      </span>
                      {outcome === "retrying" && (
                        <span className="text-sm text-muted">
                          {t("deliveries.nextAttempt", {
                            attempts: delivery.attempts,
                            when: format.dateTime(delivery.nextAttemptAt, { timeStyle: "short" }),
                          })}
                        </span>
                      )}
                      {delivery.lastError && outcome !== "delivered" && (
                        <span className="text-sm break-words text-down">{delivery.lastError}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}
      </main>
    </div>
  );
}

type Outcome = "delivered" | "failed" | "retrying" | "queued";

/** `retrying` is a delivery that already failed once and has attempts left. */
function outcomeOf(delivery: RecentDelivery): Outcome {
  if (delivery.status !== "pending") return delivery.status;
  return delivery.lastError ? "retrying" : "queued";
}

const toneClass: Record<Outcome, string> = {
  delivered: "bg-up",
  failed: "bg-down",
  retrying: "bg-degraded",
  queued: "bg-pending",
};
