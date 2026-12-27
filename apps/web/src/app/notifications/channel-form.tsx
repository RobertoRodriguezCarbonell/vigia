"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { TextField } from "@/components/text-field";
import { addChannel } from "./actions";
import { type ChannelFormState, type ChannelValues, emptyChannelValues } from "./form-data";
import { MonitorCheckboxes, type MonitorOption } from "./monitor-checkboxes";

const TYPES = ["email", "webhook"] as const;
const SECURITIES = ["starttls", "tls", "none"] as const;

export function ChannelForm(props: {
  monitors: MonitorOption[];
  maxNameLength: number;
  maxRecipients: number;
}) {
  const t = useTranslations("Notifications");
  const initial: ChannelFormState = {
    values: emptyChannelValues("email"),
    // A new channel hears about every monitor unless the user says otherwise.
    monitorIds: props.monitors.map((monitor) => monitor.id),
    invalid: [],
    outcome: "untouched",
  };
  const [state, formAction, pending] = useActionState(addChannel, initial);
  const [type, setType] = useState<ChannelValues["type"]>(initial.values.type);
  const invalid = (name: string) => state.invalid.includes(name);
  const limits = { maxNameLength: props.maxNameLength, maxRecipients: props.maxRecipients };

  /** A text field of the channel, with its label, help and error from the translations. */
  const field = (
    name: Exclude<keyof ChannelValues, "type" | "security"> | "password",
    input: Omit<Parameters<typeof TextField>[0], "name" | "label"> = {},
  ) => (
    <TextField
      name={name}
      label={t(`fields.${name}.label`)}
      help={invalid(name) ? t(`fields.${name}.error`, limits) : t(`fields.${name}.help`, limits)}
      invalid={invalid(name)}
      defaultValue={name === "password" ? "" : state.values[name]}
      {...input}
    />
  );

  return (
    // The server has the last word on validation, and says it in the visitor's language.
    <form action={formAction} noValidate className="flex flex-col gap-6">
      <fieldset className="flex flex-col gap-3">
        <legend className="text-sm font-medium">{t("type.label")}</legend>
        <div className="mt-1.5 grid grid-cols-2 gap-3">
          {TYPES.map((option) => (
            <label
              key={option}
              className="flex cursor-pointer items-center gap-3 rounded-md border border-line px-4 py-3 has-checked:border-ink"
            >
              <input
                type="radio"
                name="type"
                value={option}
                checked={type === option}
                onChange={() => setType(option)}
                className="size-4 accent-ink"
              />
              <span>{t(`type.${option}`)}</span>
            </label>
          ))}
        </div>
        <p className="text-sm text-muted">{t(`type.help.${type}`)}</p>
      </fieldset>

      {type === "webhook" &&
        field("url", {
          type: "url",
          inputMode: "url",
          placeholder: "https://example.com/hooks/vigia",
        })}

      {type === "email" && (
        <>
          {field("to", { inputMode: "email", placeholder: "you@example.com" })}
          {field("from", { type: "email", inputMode: "email", placeholder: "vigia@example.com" })}
          <div className="grid gap-6 sm:grid-cols-[2fr_1fr]">
            {field("host", { placeholder: "smtp.example.com", autoCapitalize: "none" })}
            {field("port", { inputMode: "numeric" })}
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="security" className="text-sm font-medium">
              {t("fields.security.label")}
            </label>
            <select
              // Remounted with what was sent: React does not move a select to a
              // new default when it resets the form after the action.
              key={state.values.security}
              id="security"
              name="security"
              defaultValue={state.values.security}
              aria-invalid={invalid("security")}
              aria-describedby="security-help"
              className="rounded-md border border-line bg-paper px-3 py-2 outline-none focus-visible:border-ink aria-invalid:border-down"
            >
              {SECURITIES.map((option) => (
                <option key={option} value={option}>
                  {t(`fields.security.options.${option}`)}
                </option>
              ))}
            </select>
            <p id="security-help" className="text-sm text-muted">
              {t("fields.security.help")}
            </p>
          </div>
          <div className="grid gap-6 sm:grid-cols-2">
            {field("username", { autoComplete: "off", autoCapitalize: "none" })}
            {field("password", { type: "password", autoComplete: "new-password" })}
          </div>
        </>
      )}

      {field("name")}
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
