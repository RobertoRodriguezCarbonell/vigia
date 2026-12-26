"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { TextField } from "@/components/text-field";
import { createAdminAccount } from "./actions";

export function SetupForm(props: { minPasswordLength: number; maxPasswordLength: number }) {
  const t = useTranslations("Setup");
  const [state, formAction, pending] = useActionState(createAdminAccount, {
    email: "",
    invalid: [],
    problem: null,
  });
  const wrongCode = state.problem === "wrongCode";
  const invalidEmail = state.invalid.includes("email");
  const invalidPassword = state.invalid.includes("password");

  return (
    // The server has the last word on validation, and says it in the visitor's language.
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
        name="email"
        label={t("email.label")}
        help={invalidEmail ? t("email.error") : t("email.help")}
        invalid={invalidEmail}
        type="email"
        inputMode="email"
        autoComplete="username"
        defaultValue={state.email}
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

      <div>
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-ink px-4 py-2 font-medium text-paper disabled:opacity-60"
        >
          {pending ? t("submitting") : t("submit")}
        </button>
      </div>
    </form>
  );
}
