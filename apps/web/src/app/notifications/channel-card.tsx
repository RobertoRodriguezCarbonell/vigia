"use client";

import { useTranslations } from "next-intl";
import { useActionState, useTransition } from "react";
import { removeChannel, saveChannelMonitors, testChannel } from "./actions";
import type { ChannelMonitorsState, ChannelTestState } from "./form-data";
import { MonitorCheckboxes, type MonitorOption } from "./monitor-checkboxes";

type Props = {
  channel: {
    id: string;
    name: string;
    type: "webhook" | "email" | "discord" | "slack" | "telegram";
    /** Where it sends, or null when its settings cannot be read. */
    destination: string | null;
    monitorIds: string[];
  };
  monitors: MonitorOption[];
};

/** One existing channel: where it sends, a way to test it, which monitors it hears about, and a way to delete it. */
export function ChannelCard({ channel, monitors }: Props) {
  const t = useTranslations("Notifications");
  const initial: ChannelMonitorsState = { monitorIds: channel.monitorIds, outcome: "untouched" };
  const [state, formAction, saving] = useActionState(
    saveChannelMonitors.bind(null, channel.id),
    initial,
  );
  const untested: ChannelTestState = { outcome: "untouched" };
  const [test, testAction, testing] = useActionState(testChannel.bind(null, channel.id), untested);
  const [deleting, startDeleting] = useTransition();

  const remove = () => {
    if (!window.confirm(t("deleteConfirm", { name: channel.name }))) return;
    startDeleting(() => removeChannel(channel.id));
  };

  return (
    <li className="flex flex-col gap-4 py-6">
      <div className="flex items-start justify-between gap-6">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate font-medium">{channel.name}</span>
          <span className="truncate text-sm text-muted">
            {t(`type.${channel.type}`)}
            {channel.destination !== null && (
              <>
                {" · "}
                <span className="font-mono">{channel.destination}</span>
              </>
            )}
          </span>
        </div>
        <button
          type="button"
          onClick={remove}
          disabled={deleting}
          className="shrink-0 cursor-pointer text-sm text-muted transition-colors hover:text-down disabled:opacity-60"
        >
          {t("delete")}
        </button>
      </div>

      {channel.destination === null && (
        <p role="alert" className="text-sm text-down">
          {t("unreadable")}
        </p>
      )}

      <form action={testAction} className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="submit"
          disabled={testing}
          className="rounded-md border border-line px-3 py-1.5 text-sm font-medium disabled:opacity-60"
        >
          {testing ? t("test.sending") : t("test.send")}
        </button>
        <p aria-live="polite" className="min-w-0 text-sm break-words">
          {!testing && test.outcome === "sent" && <span className="text-up">{t("test.sent")}</span>}
          {!testing && test.outcome === "failed" && (
            <span className="text-down">{t("test.failed", { error: test.error })}</span>
          )}
          {!testing && test.outcome === "notSent" && (
            <span className="text-down">{t("test.notSent")}</span>
          )}
        </p>
      </form>

      <form action={formAction} className="flex flex-col gap-4">
        <MonitorCheckboxes
          monitors={monitors}
          checked={state.monitorIds}
          legend={t("monitors.label")}
          empty={t("monitors.none")}
        />
        {monitors.length > 0 && (
          <div className="flex items-center gap-4">
            <button
              type="submit"
              disabled={saving}
              className="rounded-md border border-line px-3 py-1.5 text-sm font-medium disabled:opacity-60"
            >
              {saving ? t("saving") : t("save")}
            </button>
            <p aria-live="polite" className="text-sm">
              {!saving && state.outcome === "saved" && (
                <span className="text-up">{t("saved")}</span>
              )}
              {!saving && state.outcome === "notSaved" && (
                <span className="text-down">{t("notSaved")}</span>
              )}
            </p>
          </div>
        )}
      </form>
    </li>
  );
}
