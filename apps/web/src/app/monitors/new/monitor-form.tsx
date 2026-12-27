"use client";

import type { MonitorField } from "@vigia/engine";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { type InputHTMLAttributes, useActionState } from "react";
import { addMonitor } from "./actions";
import type { MonitorFormState } from "./form-data";

type Limits = {
  minIntervalSeconds: number;
  maxIntervalSeconds: number;
  minTimeoutSeconds: number;
  maxTimeoutSeconds: number;
  maxRetries: number;
  minSlowThresholdMs: number;
  maxSlowThresholdMs: number;
  maxCertExpiryDays: number;
};

export function MonitorForm(props: {
  defaults: MonitorFormState["values"];
  limits: Limits;
  /** The channels that can hear about the monitor. All start ticked. */
  channels: { id: string; name: string }[];
}) {
  const t = useTranslations("NewMonitor");
  const [state, formAction, pending] = useActionState(addMonitor, {
    values: props.defaults,
    channelIds: props.channels.map((channel) => channel.id),
    invalid: [],
    notSaved: false,
  });
  const { limits } = props;

  const field = (name: MonitorField, input: InputHTMLAttributes<HTMLInputElement> = {}) => {
    const invalid = state.invalid.includes(name);
    return (
      <div className="flex flex-col gap-1.5">
        <label htmlFor={name} className="text-sm font-medium">
          {t(`fields.${name}.label`)}
        </label>
        <input
          id={name}
          name={name}
          defaultValue={state.values[name] ?? ""}
          aria-invalid={invalid}
          aria-describedby={`${name}-help`}
          className="rounded-md border border-line bg-transparent px-3 py-2 outline-none focus-visible:border-ink aria-invalid:border-down"
          {...input}
        />
        <p id={`${name}-help`} className={`text-sm ${invalid ? "text-down" : "text-muted"}`}>
          {invalid ? t(`fields.${name}.error`, limits) : t(`fields.${name}.help`, limits)}
        </p>
      </div>
    );
  };

  return (
    // The server has the last word on validation, and says it in the visitor's language.
    <form action={formAction} noValidate className="flex flex-col gap-6">
      {field("url", { type: "url", inputMode: "url", placeholder: "https://example.com" })}
      {field("name")}
      <div className="grid gap-6 sm:grid-cols-2">
        {field("intervalSeconds", { inputMode: "numeric" })}
        {field("timeoutSeconds", { inputMode: "numeric" })}
      </div>
      {field("acceptedStatusCodes")}
      {field("expectedText")}
      {field("retries", { inputMode: "numeric" })}
      <div className="grid gap-6 sm:grid-cols-2">
        {field("slowThresholdMs", { inputMode: "numeric" })}
        {field("certExpiryDays", { inputMode: "numeric" })}
      </div>

      <fieldset aria-describedby="channelIds-help" className="flex flex-col gap-3">
        <legend className="text-sm font-medium">{t("channels.label")}</legend>
        <p id="channelIds-help" className="mt-1.5 text-sm text-muted">
          {props.channels.length > 0
            ? t("channels.help")
            : t.rich("channels.none", {
                link: (chunks) => (
                  <Link href="/notifications" className="underline hover:text-ink">
                    {chunks}
                  </Link>
                ),
              })}
        </p>
        {props.channels.length > 0 && (
          <div className="flex flex-col divide-y divide-line rounded-md border border-line">
            {props.channels.map((channel) => (
              <label key={channel.id} className="flex cursor-pointer items-center gap-3 px-4 py-3">
                <input
                  type="checkbox"
                  name="channelIds"
                  value={channel.id}
                  defaultChecked={state.channelIds.includes(channel.id)}
                  className="size-4 accent-ink"
                />
                <span className="truncate">{channel.name}</span>
              </label>
            ))}
          </div>
        )}
      </fieldset>

      {state.notSaved && (
        <p role="alert" className="text-sm text-down">
          {t("notSaved")}
        </p>
      )}

      <div className="flex items-center gap-4">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-ink px-4 py-2 font-medium text-paper disabled:opacity-60"
        >
          {pending ? t("submitting") : t("submit")}
        </button>
        <Link href="/" className="text-muted hover:text-ink">
          {t("cancel")}
        </Link>
      </div>
    </form>
  );
}
