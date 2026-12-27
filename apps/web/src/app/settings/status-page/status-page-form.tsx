"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { TextField } from "@/components/text-field";
import type { MonitorOption } from "../../notifications/monitor-checkboxes";
import { saveStatusPageSettings } from "./actions";
import { publicNameField, type StatusPageFormState } from "./form-data";

type Props = {
  enabled: boolean;
  name: string;
  /** The monitors the page shows now. */
  monitorIds: string[];
  /** What the page calls the monitors that have a name of their own for it. */
  publicNames: Record<string, string>;
  /** The monitors named after where they point: not shown without a public name. */
  namedAfterAddress: string[];
  monitors: MonitorOption[];
  // Passed in: importing the engine here would pull the database driver into the browser.
  maxNameLength: number;
  maxPublicNameLength: number;
};

/** Whether the status page is public, what it is called and which monitors it shows. */
export function StatusPageForm(props: Props) {
  const t = useTranslations("StatusPageSettings");
  const initial: StatusPageFormState = {
    enabled: props.enabled,
    name: props.name,
    monitorIds: props.monitorIds,
    publicNames: props.publicNames,
    invalidName: false,
    invalidMonitorIds: [],
    outcome: "untouched",
  };
  const [state, formAction, pending] = useActionState(saveStatusPageSettings, initial);
  const invalid = state.invalidName;
  // Remounted with what the server answered: boxes do not move to a new default when the form is reset.
  const answer = JSON.stringify([state.enabled, state.name, state.monitorIds, state.publicNames]);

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

      <fieldset key={`monitors ${answer}`} className="flex flex-col gap-3">
        <legend className="text-sm font-medium">{t("monitors.label")}</legend>
        {props.monitors.length === 0 ? (
          <p className="mt-1.5 text-sm text-muted">{t("monitors.none")}</p>
        ) : (
          <>
            <p className="mt-1.5 text-sm text-muted">{t("monitors.help")}</p>
            <div className="flex flex-col divide-y divide-line rounded-md border border-line">
              {props.monitors.map((monitor) => {
                const field = publicNameField(monitor.id);
                const refused = state.invalidMonitorIds.includes(monitor.id);
                // Its name is where it points: the page will not show that.
                const needsName = props.namedAfterAddress.includes(monitor.id);
                return (
                  <div key={monitor.id} className="flex flex-col gap-2 px-4 py-3">
                    <label className="flex cursor-pointer items-center gap-3">
                      <input
                        type="checkbox"
                        name="monitorIds"
                        value={monitor.id}
                        defaultChecked={state.monitorIds.includes(monitor.id)}
                        className="size-4 accent-ink"
                      />
                      <span className="truncate">{monitor.name}</span>
                    </label>
                    <input
                      name={field}
                      aria-label={t("monitors.publicName", { monitor: monitor.name })}
                      aria-invalid={refused}
                      aria-describedby={refused || needsName ? `${field}-help` : undefined}
                      defaultValue={state.publicNames[monitor.id] ?? ""}
                      placeholder={
                        needsName
                          ? t("monitors.placeholderRequired")
                          : t("monitors.placeholder", { monitor: monitor.name })
                      }
                      className="rounded-md border border-line bg-transparent px-3 py-1.5 text-sm outline-none focus-visible:border-ink aria-invalid:border-down"
                    />
                    {(refused || needsName) && (
                      <p
                        id={`${field}-help`}
                        role={refused ? "alert" : undefined}
                        className={`text-sm ${refused ? "text-down" : "text-muted"}`}
                      >
                        {refused
                          ? t("monitors.error", { maxPublicNameLength: props.maxPublicNameLength })
                          : t("monitors.namedAfterAddress")}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </fieldset>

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
