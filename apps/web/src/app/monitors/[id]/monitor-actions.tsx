"use client";

import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { removeMonitor, setMonitorPaused } from "./actions";

/** Pause or resume, and delete: the two things done to a monitor without leaving its page. */
export function MonitorActions(props: { monitorId: string; name: string; paused: boolean }) {
  const t = useTranslations("MonitorDetail");
  const [working, start] = useTransition();

  const togglePaused = () => start(() => setMonitorPaused(props.monitorId, !props.paused));
  const remove = () => {
    if (!window.confirm(t("deleteConfirm", { name: props.name }))) return;
    start(() => removeMonitor(props.monitorId));
  };

  return (
    <>
      <button
        type="button"
        onClick={togglePaused}
        disabled={working}
        className="cursor-pointer rounded-md border border-line px-3 py-1.5 text-sm font-medium disabled:opacity-60"
      >
        {props.paused ? t("resume") : t("pause")}
      </button>
      <button
        type="button"
        onClick={remove}
        disabled={working}
        className="cursor-pointer px-1 text-sm text-muted transition-colors hover:text-down disabled:opacity-60"
      >
        {t("delete")}
      </button>
    </>
  );
}
