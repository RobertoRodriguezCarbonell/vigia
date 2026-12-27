"use client";

import type { MonitorField } from "@vigia/engine";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { type InputHTMLAttributes, useActionState, useState } from "react";
import { dnsRecordTypes, type MonitorFormState, type MonitorType, monitorTypes } from "./form-data";

type Limits = {
  minIntervalSeconds: number;
  maxIntervalSeconds: number;
  minTimeoutSeconds: number;
  maxTimeoutSeconds: number;
  maxRetries: number;
  minSlowThresholdMs: number;
  maxSlowThresholdMs: number;
  maxCertExpiryDays: number;
  maxGraceSeconds: number;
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
   * What the monitor checks. Given when editing, where it cannot be changed;
   * left out when adding, where the form asks.
   */
  type?: MonitorType;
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
  const [type, setType] = useState<MonitorType>(props.type ?? "http");
  // Kept here, not sent back by the server after an attempt: it holds a password.
  const [connectionString, setConnectionString] = useState("");
  const [password, setPassword] = useState("");
  // Kept here as well: a tick box goes back to how it started when the form is reset.
  const [allowPrivate, setAllowPrivate] = useState(props.values.allowPrivate === "on");
  // Kept here too, so it outlives the reset of the form after each attempt.
  const [recordType, setRecordType] = useState(props.values.recordType ?? "A");
  const { limits, channels } = props;
  const http = type === "http";
  const database = type === "postgres" || type === "redis";
  const heartbeat = type === "heartbeat";
  // What is checked is a service, not a site: where the words differ, it has its own.
  const service = !http;
  const example = database ? connectionExamples[type] : "";

  const field = (name: MonitorField, input: InputHTMLAttributes<HTMLInputElement> = {}) => {
    const invalid = state.invalid.includes(name);
    // A heartbeat monitor's name and interval mean something else, and say so.
    const texts =
      heartbeat && (name === "name" || name === "intervalSeconds")
        ? (`heartbeat.fields.${name}` as const)
        : (`fields.${name}` as const);
    const help =
      name === "connectionString" && props.type
        ? ("fields.connectionString.keep" as const)
        : // A monitor that already signs in has a password to keep.
          name === "password" && props.values.username
          ? ("fields.password.keep" as const)
          : service && !heartbeat && hasServiceHelp(name)
            ? (`service.fields.${name}.help` as const)
            : (`${texts}.help` as const);
    const values = { ...limits, example };
    return (
      <div className="flex flex-col gap-1.5">
        <label htmlFor={name} className="text-sm font-medium">
          {t(`${texts}.label`)}
        </label>
        <input
          id={name}
          name={name}
          // A field that brings its own value keeps it itself; the rest start with what was typed.
          defaultValue={input.value === undefined ? (state.values[name] ?? "") : undefined}
          aria-invalid={invalid}
          aria-describedby={`${name}-help`}
          className="rounded-md border border-line bg-transparent px-3 py-2 outline-none focus-visible:border-ink aria-invalid:border-down"
          {...input}
        />
        <p id={`${name}-help`} className={`text-sm ${invalid ? "text-down" : "text-muted"}`}>
          {invalid ? t(`${texts}.error`, values) : t(help, values)}
        </p>
      </div>
    );
  };

  return (
    // The server has the last word on validation, and says it in the visitor's language.
    <form action={formAction} noValidate className="flex flex-col gap-6">
      {/* Sent from here, not from the buttons: the form is reset after each attempt, and this is not. */}
      <input type="hidden" name="type" value={type} />
      {!props.type && (
        <div className="flex flex-col gap-3">
          <span id="type-label" className="text-sm font-medium">
            {t("type.label")}
          </span>
          <div role="radiogroup" aria-labelledby="type-label" className="grid gap-3 sm:grid-cols-2">
            {monitorTypes.map((option) => (
              // biome-ignore lint/a11y/useSemanticElements: a radio input forgets its state when the form is reset.
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={type === option}
                onClick={() => setType(option)}
                className="flex flex-col gap-0.5 rounded-md border border-line px-4 py-3 text-left outline-none focus-visible:border-ink aria-checked:border-ink aria-checked:bg-ink/5"
              >
                <span className="font-medium">{t(`type.${option}.label`)}</span>
                <span className="text-sm text-muted">{t(`type.${option}.help`)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {http && field("url", { type: "url", inputMode: "url", placeholder: "https://example.com" })}
      {http && (
        <div className="flex flex-col gap-1.5">
          <input type="hidden" name="allowPrivate" value={allowPrivate ? "on" : ""} />
          {/* biome-ignore lint/a11y/useSemanticElements: a checkbox input forgets its state when the form is reset. */}
          <button
            type="button"
            role="checkbox"
            aria-checked={allowPrivate}
            aria-describedby="allowPrivate-help"
            onClick={() => setAllowPrivate(!allowPrivate)}
            className="group flex items-center gap-3 rounded-md border border-line px-4 py-3 text-left outline-none focus-visible:border-ink aria-checked:border-ink"
          >
            <span
              aria-hidden
              className="flex size-4 shrink-0 items-center justify-center rounded-sm border border-muted text-xs leading-none text-paper group-aria-checked:border-ink group-aria-checked:bg-ink"
            >
              {allowPrivate && "✓"}
            </span>
            <span className="font-medium">{t("fields.allowPrivate.label")}</span>
          </button>
          <p id="allowPrivate-help" className="text-sm text-muted">
            {t("fields.allowPrivate.help")}
          </p>
        </div>
      )}
      {type === "tcp" && (
        <div className="grid gap-6 sm:grid-cols-[2fr_1fr]">
          {field("host", { placeholder: "db.example.com", autoCapitalize: "none" })}
          {field("port", { inputMode: "numeric", placeholder: "5432" })}
        </div>
      )}
      {database &&
        // Hidden as it is typed: it holds a password.
        field("connectionString", {
          type: "password",
          value: connectionString,
          onChange: (event) => setConnectionString(event.target.value),
          autoComplete: "off",
          spellCheck: false,
          placeholder: props.type ? undefined : example,
        })}
      {type === "dns" && (
        <>
          {field("hostname", { placeholder: "example.com", autoCapitalize: "none" })}
          <div className="flex flex-col gap-1.5">
            {/* Sent from here: a select, like a radio input, forgets its state when the form is reset. */}
            <input type="hidden" name="recordType" value={recordType} />
            <span id="recordType-label" className="text-sm font-medium">
              {t("fields.recordType.label")}
            </span>
            <div
              role="radiogroup"
              aria-labelledby="recordType-label"
              aria-describedby="recordType-help"
              className="flex flex-wrap gap-2"
            >
              {dnsRecordTypes.map((option) => (
                // biome-ignore lint/a11y/useSemanticElements: a radio input forgets its state when the form is reset.
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={recordType === option}
                  onClick={() => setRecordType(option)}
                  className="rounded-md border border-line px-3 py-1.5 font-mono text-sm outline-none focus-visible:border-ink aria-checked:border-ink aria-checked:bg-ink aria-checked:text-paper"
                >
                  {option}
                </button>
              ))}
            </div>
            <p
              id="recordType-help"
              className={`text-sm ${state.invalid.includes("recordType") ? "text-down" : "text-muted"}`}
            >
              {t(`fields.recordType.${state.invalid.includes("recordType") ? "error" : "help"}`)}
            </p>
          </div>
          {field("expectedValue", { autoCapitalize: "none", spellCheck: false })}
        </>
      )}
      {field("name")}
      <div className="grid gap-6 sm:grid-cols-2">
        {field("intervalSeconds", { inputMode: "numeric" })}
        {/* It waits to be called: what it has is how late the call may be, not a timeout. */}
        {heartbeat
          ? field("graceSeconds", { inputMode: "numeric" })
          : field("timeoutSeconds", { inputMode: "numeric" })}
      </div>
      {http && field("acceptedStatusCodes")}
      {http && field("expectedText")}
      {http && (
        <div className="grid gap-6 sm:grid-cols-2">
          {field("username", { autoComplete: "off", autoCapitalize: "none", spellCheck: false })}
          {/* Hidden as it is typed, and kept here: the server never sends it back. */}
          {field("password", {
            type: "password",
            value: password,
            onChange: (event) => setPassword(event.target.value),
            autoComplete: "new-password",
          })}
        </div>
      )}
      {!heartbeat && field("retries", { inputMode: "numeric" })}
      {heartbeat ? (
        !props.type && <p className="text-sm text-muted">{t("heartbeat.afterSaving")}</p>
      ) : http ? (
        <div className="grid gap-6 sm:grid-cols-2">
          {field("slowThresholdMs", { inputMode: "numeric" })}
          {field("certExpiryDays", { inputMode: "numeric" })}
        </div>
      ) : (
        field("slowThresholdMs", { inputMode: "numeric" })
      )}

      {channels && (
        <fieldset aria-describedby="channelIds-help" className="flex flex-col gap-3">
          <legend className="text-sm font-medium">{t("channels.label")}</legend>
          <p id="channelIds-help" className="mt-1.5 text-sm text-muted">
            {channels.length > 0
              ? t(service ? "service.channels.help" : "channels.help")
              : t.rich(service ? "service.channels.none" : "channels.none", {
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
            <span className="font-medium">
              {t(`${service ? "service.test" : "test"}.result.${state.test.status}`)}
            </span>
            <span className="text-sm break-words text-muted">
              {[
                state.test.message,
                state.test.latencyMs !== null && t("test.latency", { ms: state.test.latencyMs }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            <span className="text-sm text-muted">
              {t(service ? "service.test.notSaved" : "test.notSaved")}
            </span>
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
        {/* Nothing to try out for a monitor that waits to be called. */}
        {!heartbeat && (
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
        )}
        <Link href={props.cancelHref} className="text-muted hover:text-ink">
          {t("cancel")}
        </Link>
      </div>
    </form>
  );
}

/** The fields whose help talks about a site, and so reads differently for any other type. */
const serviceHelpFields = ["name", "retries", "slowThresholdMs"] as const;

function hasServiceHelp(name: MonitorField): name is (typeof serviceHelpFields)[number] {
  return (serviceHelpFields as readonly MonitorField[]).includes(name);
}

/** What a connection string of each type looks like. Not translated: it is the same everywhere. */
const connectionExamples = {
  postgres: "postgres://user:password@host:5432/database",
  redis: "redis://:password@host:6379",
} as const;

const testTone = { up: "bg-up", degraded: "bg-degraded", down: "bg-down" } as const;
