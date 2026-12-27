"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { TextField } from "@/components/text-field";
import { MonitorCheckboxes, type MonitorOption } from "../../notifications/monitor-checkboxes";
import { saveStatusPageSettings } from "./actions";
import type { StatusPageFormState } from "./form-data";

type Props = {
  enabled: boolean;
  name: string;
  /** The monitors the page shows now. */
  monitorIds: string[];
  monitors: MonitorOption[];
  // Passed in: importing the engine here would pull the database driver into the browser.
  maxNameLength: number;
};

/** Whether the status page is public, what it is called and which monitors it shows. */
export function StatusPageForm(props: Props) {
  const t = useTranslations("StatusPageSettings");
  const initial: StatusPageFormState = {
    enabled: props.enabled,
    name: props.name,
    monitorIds: props.monitorIds,
    outcome: "untouched",
  };
  const [state, formAction, pending] = useActionState(saveStatusPageSettings, initial);
  const invalid = state.outcome === "invalid";
  // Remounted with what the server answered: boxes do not move to a new default when the form is reset.
  const answer = JSON.stringify([state.enabled, state.name, state.monitorIds]);

  return (
    <form action={formAction} noValidate className="flex flex-col gap-6">
      <div key={`enabled ${answer}`} className="flex flex-col gap-1.5">
        <label className="flex cursor-pointer items-center gap-3 rounded-md border border-line px-4 py-3 has-checked:border-ink">
          <input
            type="checkbox"
            name="enabled"
            defaultChecked={state.enabled}
            aria-describedby="enabled-help"
            className="size-4 accent-ink"
          />
          <span className="font-medium">{t("enabled.label")}</span>
        </label>
        <p id="enabled-help" className="text-sm text-muted">
          {t("enabled.help")}
        </p>
      </div>

      <TextField
        key={`name ${answer}`}
        name="name"
        label={t("name.label")}
        help={invalid ? t("name.error", { maxNameLength: props.maxNameLength }) : t("name.help")}
        invalid={invalid}
        defaultValue={state.name}
      />

      <div key={`monitors ${answer}`} className="flex flex-col gap-1.5">
        <MonitorCheckboxes
          monitors={props.monitors}
          checked={state.monitorIds}
          legend={t("monitors.label")}
          empty={t("monitors.none")}
        />
        {props.monitors.length > 0 && <p className="text-sm text-muted">{t("monitors.help")}</p>}
      </div>

      <div className="flex items-center gap-4">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-ink px-4 py-2 font-medium text-paper disabled:opacity-60"
        >
          {pending ? t("saving") : t("save")}
        </button>
        {/* Always present so screen readers announce the change. */}
        <p aria-live="polite" className="text-sm">
          {!pending && state.outcome === "saved" && <span className="text-up">{t("saved")}</span>}
          {!pending && state.outcome === "notSaved" && (
            <span className="text-down">{t("notSaved")}</span>
          )}
        </p>
      </div>
    </form>
  );
}
