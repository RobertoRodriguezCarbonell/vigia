"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { TextField } from "@/components/text-field";
import { addChannel } from "./actions";
import type { ChannelFormState } from "./form-data";
import { MonitorCheckboxes, type MonitorOption } from "./monitor-checkboxes";

export function ChannelForm(props: { monitors: MonitorOption[]; maxNameLength: number }) {
  const t = useTranslations("Notifications");
  const initial: ChannelFormState = {
    values: { name: "", url: "" },
    // A new channel hears about every monitor unless the user says otherwise.
    monitorIds: props.monitors.map((monitor) => monitor.id),
    invalid: [],
    outcome: "untouched",
  };
  const [state, formAction, pending] = useActionState(addChannel, initial);
  const invalid = (name: string) => state.invalid.includes(name);

  return (
    // The server has the last word on validation, and says it in the visitor's language.
    <form action={formAction} noValidate className="flex flex-col gap-6">
      <TextField
        name="url"
        type="url"
        inputMode="url"
        placeholder="https://example.com/hooks/vigia"
        label={t("fields.url.label")}
        help={invalid("url") ? t("fields.url.error") : t("fields.url.help")}
        invalid={invalid("url")}
        defaultValue={state.values.url}
      />
      <TextField
        name="name"
        label={t("fields.name.label")}
        help={
          invalid("name")
            ? t("fields.name.error", { maxNameLength: props.maxNameLength })
            : t("fields.name.help")
        }
        invalid={invalid("name")}
        defaultValue={state.values.name}
      />
      <MonitorCheckboxes
        monitors={props.monitors}
        checked={state.monitorIds}
        legend={t("monitors.label")}
        empty={t("monitors.none")}
      />

      <div className="flex items-center gap-4">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-ink px-4 py-2 font-medium text-paper disabled:opacity-60"
        >
          {pending ? t("submitting") : t("submit")}
        </button>
        {/* Always present so screen readers announce the change. */}
        <p aria-live="polite" className="text-sm">
          {!pending && state.outcome === "saved" && <span className="text-up">{t("added")}</span>}
          {!pending && state.outcome === "notSaved" && (
            <span className="text-down">{t("notSaved")}</span>
          )}
        </p>
      </div>
    </form>
  );
}
