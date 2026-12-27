"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { MonitorCheckboxes } from "@/app/notifications/monitor-checkboxes";
import { type MonitorChannelsState, saveMonitorChannels } from "./actions";

export function ChannelsForm(props: {
  monitorId: string;
  channels: { id: string; name: string }[];
  /** The channels that hear about the monitor now. */
  checked: string[];
}) {
  const t = useTranslations("MonitorChannels");
  const initial: MonitorChannelsState = { channelIds: props.checked, outcome: "untouched" };
  const [state, formAction, saving] = useActionState(
    saveMonitorChannels.bind(null, props.monitorId),
    initial,
  );

  return (
    <form action={formAction} className="flex flex-col gap-6">
      <MonitorCheckboxes
        name="channelIds"
        monitors={props.channels}
        checked={state.channelIds}
        legend={t("label")}
        empty={t("none")}
      />
      <div className="flex items-center gap-4">
        {props.channels.length > 0 && (
          <button
            type="submit"
            disabled={saving}
            className="rounded-md bg-ink px-4 py-2 font-medium text-paper disabled:opacity-60"
          >
            {saving ? t("saving") : t("save")}
          </button>
        )}
        <Link href="/notifications" className="text-muted hover:text-ink">
          {t("manage")}
        </Link>
        <p aria-live="polite" className="text-sm">
          {!saving && state.outcome === "saved" && <span className="text-up">{t("saved")}</span>}
          {!saving && state.outcome === "notSaved" && (
            <span className="text-down">{t("notSaved")}</span>
          )}
        </p>
      </div>
    </form>
  );
}
