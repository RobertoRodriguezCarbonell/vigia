"use client";

import type { MonitorField } from "@vigia/engine";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { type InputHTMLAttributes, useActionState, useState } from "react";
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

type FormAction = (previous: MonitorFormState, formData: FormData) => Promise<MonitorFormState>;

/** The settings of a monitor, to add one or to change one that exists. */
export function MonitorForm(props: {
  /** Saves the form, or tries it out when it is sent with the test button. */
  action: FormAction;
  /** What the fields start with. */
  values: MonitorFormState["values"];
  limits: Limits;
  /**
   * The channels that can hear about the monitor, all ticked to start with.
   * Left out when editing: a monitor's channels are changed on their own page.
   */
  channels?: { id: string; name: string }[];
  /** The words on the save button, at rest and while saving. */
  submitLabel: string;
  submittingLabel: string;
  /** Where cancelling leads. */
  cancelHref: string;
}) {
  const t = useTranslations("NewMonitor");
  const [state, formAction, pending] = useActionState(props.action, {
    values: props.values,
    channelIds: (props.channels ?? []).map((channel) => channel.id),
    invalid: [],
    notSaved: false,
  });
  // Which button was pressed, so only that one says it is working.
  const [intent, setIntent] = useState<"save" | "test">("save");
  const { limits, channels } = props;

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

      {channels && (
        <fieldset aria-describedby="channelIds-help" className="flex flex-col gap-3">
          <legend className="text-sm font-medium">{t("channels.label")}</legend>
          <p id="channelIds-help" className="mt-1.5 text-sm text-muted">
            {channels.length > 0
              ? t("channels.help")
              : t.rich("channels.none", {
                  link: (chunks) => (
                    <Link href="/notifications" className="underline hover:text-ink">
                      {chunks}
                    </Link>
                  ),
                })}
          </p>
          {channels.length > 0 && (
            <div className="flex flex-col divide-y divide-line rounded-md border border-line">
              {channels.map((channel) => (
                <label
                  key={channel.id}
                  className="flex cursor-pointer items-center gap-3 px-4 py-3"
                >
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
      )}

      {state.notSaved && (
        <p role="alert" className="text-sm text-down">
          {t("notSaved")}
        </p>
      )}

      {state.test && (
        <div role="status" className="flex items-start gap-3 rounded-md border border-line p-4">
          <span
            aria-hidden
            className={`mt-2 size-2 shrink-0 rounded-full ${testTone[state.test.status]}`}
          />
          <div className="flex min-w-0 flex-col gap-1">
            <span className="font-medium">{t(`test.result.${state.test.status}`)}</span>
            <span className="text-sm break-words text-muted">
              {[
                state.test.message,
                state.test.latencyMs !== null && t("test.latency", { ms: state.test.latencyMs }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            <span className="text-sm text-muted">{t("test.notSaved")}</span>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-4">
        <button
          type="submit"
          name="intent"
          value="save"
          onClick={() => setIntent("save")}
          disabled={pending}
          className="rounded-md bg-ink px-4 py-2 font-medium text-paper disabled:opacity-60"
        >
          {pending && intent === "save" ? props.submittingLabel : props.submitLabel}
        </button>
        <button
          type="submit"
          name="intent"
          value="test"
          onClick={() => setIntent("test")}
          disabled={pending}
          className="rounded-md border border-line px-4 py-2 font-medium disabled:opacity-60"
        >
          {pending && intent === "test" ? t("test.running") : t("test.run")}
        </button>
        <Link href={props.cancelHref} className="text-muted hover:text-ink">
          {t("cancel")}
        </Link>
      </div>
    </form>
  );
}

const testTone = { up: "bg-up", degraded: "bg-degraded", down: "bg-down" } as const;
