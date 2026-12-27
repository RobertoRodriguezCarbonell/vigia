"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { TextField } from "@/components/text-field";
import { addChannel } from "./actions";
import {
  type ChannelFormState,
  type ChannelValues,
  channelTypes,
  emptyChannelValues,
  type SecretSetting,
} from "./form-data";
import { MonitorCheckboxes, type MonitorOption } from "./monitor-checkboxes";

const SECURITIES = ["starttls", "tls", "none"] as const;

export function ChannelForm(props: {
  monitors: MonitorOption[];
  maxNameLength: number;
  maxRecipients: number;
  /** What saves the form. The Notifications screen's own, unless another is given. */
  action?: (previous: ChannelFormState, formData: FormData) => Promise<ChannelFormState>;
  /** The words on the button, when they are not the usual ones. */
  submitLabel?: string;
}) {
  const t = useTranslations("Notifications");
  const initial: ChannelFormState = {
    values: emptyChannelValues("email"),
    // A new channel hears about every monitor unless the user says otherwise.
    monitorIds: props.monitors.map((monitor) => monitor.id),
    invalid: [],
    outcome: "untouched",
  };
  const [state, formAction, pending] = useActionState(props.action ?? addChannel, initial);
  const [type, setType] = useState<ChannelValues["type"]>(initial.values.type);
  const invalid = (name: string) => state.invalid.includes(name);
  const values = {
    maxNameLength: props.maxNameLength,
    maxRecipients: props.maxRecipients,
    // Which of the two the address of a chat webhook belongs to.
    platform: type,
  };
  const secrets: readonly string[] = [
    "password",
    "webhookUrl",
    "botToken",
  ] satisfies SecretSetting[];

  /** A text field of the channel, with its label, help and error from the translations. */
  const field = (
    name: Exclude<keyof ChannelValues, "type" | "security"> | SecretSetting,
    input: Omit<Parameters<typeof TextField>[0], "name" | "label"> = {},
  ) => (
    <TextField
      name={name}
      label={t(`fields.${name}.label`)}
      help={invalid(name) ? t(`fields.${name}.error`, values) : t(`fields.${name}.help`, values)}
      invalid={invalid(name)}
      // What works as a password is never sent back: it is typed again.
      defaultValue={secrets.includes(name) ? "" : state.values[name as keyof ChannelValues]}
      {...input}
    />
  );

  return (
    // The server has the last word on validation, and says it in the visitor's language.
    <form action={formAction} noValidate className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        {/* Sent from here, not from the buttons: the form is reset after each attempt, and this is not. */}
        <input type="hidden" name="type" value={type} />
        <span id="type-label" className="text-sm font-medium">
          {t("type.label")}
        </span>
        <div
          role="radiogroup"
          aria-labelledby="type-label"
          aria-describedby="type-help"
          className="flex flex-wrap gap-2"
        >
          {channelTypes.map((option) => (
            // biome-ignore lint/a11y/useSemanticElements: a radio input forgets its state when the form is reset.
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={type === option}
              onClick={() => setType(option)}
              className="rounded-md border border-line px-4 py-2 outline-none focus-visible:border-ink aria-checked:border-ink aria-checked:bg-ink aria-checked:text-paper"
            >
              {t(`type.${option}`)}
            </button>
          ))}
        </div>
        <p id="type-help" className="text-sm text-muted">
          {t(`type.help.${type}`)}
        </p>
      </div>

      {(type === "discord" || type === "slack") &&
        field("webhookUrl", {
          type: "password",
          autoComplete: "off",
          placeholder:
            type === "discord"
              ? "https://discord.com/api/webhooks/…"
              : "https://hooks.slack.com/services/…",
        })}

      {type === "telegram" && (
        <>
          {field("botToken", { type: "password", autoComplete: "off" })}
          {field("chatId", { placeholder: "-1001234567890", autoCapitalize: "none" })}
        </>
      )}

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
          {pending ? t("submitting") : (props.submitLabel ?? t("submit"))}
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
