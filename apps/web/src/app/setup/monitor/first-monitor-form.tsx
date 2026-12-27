"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { TextField } from "@/components/text-field";
import { addFirstMonitor } from "./actions";

/** The one thing the wizard asks about a first monitor: where it is. The rest has defaults. */
export function FirstMonitorForm() {
  const t = useTranslations("Setup.monitor");
  const [state, formAction, pending] = useActionState(addFirstMonitor, {
    url: "",
    name: "",
    invalid: [],
    notSaved: false,
  });
  const invalid = (field: "url" | "name") => state.invalid.includes(field);

  return (
    // The server has the last word on validation, and says it in the visitor's language.
    <form action={formAction} noValidate className="flex flex-col gap-6">
      <TextField
        name="url"
        label={t("url.label")}
        help={invalid("url") ? t("url.error") : t("url.help")}
        invalid={invalid("url")}
        type="url"
        inputMode="url"
        placeholder="https://example.com"
        defaultValue={state.url}
        required
      />
      <TextField
        name="name"
        label={t("name.label")}
        help={invalid("name") ? t("name.error") : t("name.help")}
        invalid={invalid("name")}
        defaultValue={state.name}
      />
      <p className="text-sm text-muted">{t("later")}</p>

      {state.notSaved && (
        <p role="alert" className="text-sm text-down">
          {t("notSaved")}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-4">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-ink px-4 py-2 font-medium text-paper disabled:opacity-60"
        >
          {pending ? t("submitting") : t("submit")}
        </button>
        <Link href="/setup/notifications" className="text-muted hover:text-ink">
          {t("skip")}
        </Link>
      </div>
    </form>
  );
}
