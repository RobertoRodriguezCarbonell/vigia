"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { TextField } from "@/components/text-field";
import { saveRetention } from "./actions";
import type { RetentionFormState } from "./form-state";

type Props = {
  retentionDays: number;
  // Passed in: importing the engine here would pull the database driver into the browser.
  minRetentionDays: number;
  maxRetentionDays: number;
};

export function RetentionForm(props: Props) {
  const t = useTranslations("Settings");
  const initial: RetentionFormState = {
    retentionDays: String(props.retentionDays),
    outcome: "untouched",
  };
  const [state, formAction, pending] = useActionState(saveRetention, initial);
  const invalid = state.outcome === "invalid";
  const { minRetentionDays, maxRetentionDays } = props;

  return (
    <form action={formAction} className="flex flex-col gap-6">
      <TextField
        name="retentionDays"
        label={t("retentionDays.label")}
        help={
          invalid
            ? t("retentionDays.error", { minRetentionDays, maxRetentionDays })
            : t("retentionDays.help")
        }
        invalid={invalid}
        type="number"
        inputMode="numeric"
        min={minRetentionDays}
        max={maxRetentionDays}
        step={1}
        required
        // Keyed by what the server answered, so the field shows it after each save.
        key={state.retentionDays}
        defaultValue={state.retentionDays}
      />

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
