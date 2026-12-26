"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { TextField } from "@/components/text-field";
import { resetPassword } from "./actions";

export function ResetForm(props: { minPasswordLength: number; maxPasswordLength: number }) {
  const t = useTranslations("Reset");
  const [state, formAction, pending] = useActionState(resetPassword, { problem: null });
  const wrongCode = state.problem === "wrongCode";
  const invalidPassword = state.problem === "invalidPassword";

  return (
    <form action={formAction} noValidate className="flex flex-col gap-6">
      <TextField
        name="code"
        label={t("code.label")}
        help={wrongCode ? t("code.error") : t("code.help")}
        invalid={wrongCode}
        type="password"
        autoComplete="off"
        required
      />
      <TextField
        name="password"
        label={t("password.label")}
        help={invalidPassword ? t("password.error", props) : t("password.help", props)}
        invalid={invalidPassword}
        type="password"
        autoComplete="new-password"
        required
      />

      {(state.problem === "notSaved" || state.problem === "tooManyAttempts") && (
        <p role="alert" className="text-sm text-down">
          {t(state.problem)}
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
        <Link href="/login" className="text-muted hover:text-ink">
          {t("cancel")}
        </Link>
      </div>
    </form>
  );
}
