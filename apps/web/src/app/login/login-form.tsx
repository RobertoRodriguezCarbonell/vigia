"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { TextField } from "@/components/text-field";
import { signIn } from "./actions";

export function LoginForm() {
  const t = useTranslations("Login");
  const [state, formAction, pending] = useActionState(signIn, { email: "", problem: null });

  return (
    <form action={formAction} noValidate className="flex flex-col gap-6">
      <TextField
        name="email"
        label={t("email")}
        type="email"
        inputMode="email"
        autoComplete="username"
        defaultValue={state.email}
        required
      />
      <TextField
        name="password"
        label={t("password")}
        type="password"
        autoComplete="current-password"
        required
      />

      {state.problem && (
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
