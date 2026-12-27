"use server";

import {
  type CreateAdminResult,
  createAdmin,
  readCode,
  releaseAttempt,
  reserveAttempt,
} from "@vigia/auth";
import { setDefaultLocale } from "@vigia/engine";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { isLocale, LOCALE_COOKIE } from "@/i18n/locale";
import { clientAddress, getAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { startWizard } from "@/lib/setup-wizard";
import type { SetupFormState } from "./form-state";

const text = (value: FormDataEntryValue | null) => (typeof value === "string" ? value : "");

const ONE_YEAR_IN_SECONDS = 60 * 60 * 24 * 365;

/**
 * The first step of the wizard: the language. It is kept in the browser of
 * whoever chose it, like the language switcher does, and becomes the
 * installation's when the account is created. Nothing is saved before that:
 * anyone can open a fresh installation, and only who has the setup code
 * should be able to change it.
 */
export async function chooseSetupLanguage(formData: FormData): Promise<void> {
  const locale = formData.get("locale");
  if (isLocale(locale)) {
    (await cookies()).set(LOCALE_COOKIE, locale, {
      maxAge: ONE_YEAR_IN_SECONDS,
      sameSite: "lax",
      path: "/",
    });
    revalidatePath("/", "layout");
  }
  redirect("/setup?step=account");
}

/**
 * Creates the admin account of a fresh installation, makes the language the
 * wizard is in the installation's, signs them in and goes on with the wizard.
 */
export async function createAdminAccount(
  _previous: SetupFormState,
  formData: FormData,
): Promise<SetupFormState> {
  const email = text(formData.get("email")).trim();
  const password = text(formData.get("password"));
  const db = getDb();
  const auth = await getAuth();
  if (!db || !auth) return { email, invalid: [], problem: "notSaved" };

  let result: CreateAdminResult;
  try {
    // Counted before the code is looked at; given back unless the code was wrong.
    const attempt = await reserveAttempt(db, "setup", await clientAddress());
    if (attempt === null) return { email, invalid: [], problem: "tooManyAttempts" };
    result = await createAdmin(db, {
      code: text(formData.get("code")),
      expectedCode: readCode(process.env.VIGIA_SETUP_CODE),
      email,
      password,
    });
    if (result.ok || result.reason !== "wrongCode") await releaseAttempt(db, attempt);
  } catch (error) {
    console.error("Could not create the admin account:", error);
    return { email, invalid: [], problem: "notSaved" };
  }
  if (!result.ok) {
    if (result.reason === "invalid") return { email, invalid: result.invalid, problem: null };
    if (result.reason === "wrongCode") return { email, invalid: [], problem: "wrongCode" };
    // The page explains a missing code, and sends to sign in when the account exists.
    redirect("/setup");
  }

  try {
    // The language chosen in the first step, now that someone with the code is behind it.
    await setDefaultLocale(db, await getLocale());
  } catch (error) {
    // The account exists; the language can be set again in Settings.
    console.error("Could not save the language of the installation:", error);
  }

  try {
    await auth.api.signInEmail({
      body: { email: result.email, password },
      headers: await headers(),
    });
  } catch (error) {
    // The account exists; signing in by hand still works.
    console.error("Could not sign in after creating the admin account:", error);
    redirect("/login");
  }
  await startWizard();
  redirect("/setup/monitor");
}
