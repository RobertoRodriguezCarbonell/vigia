"use server";

import {
  type CreateAdminResult,
  createAdmin,
  readCode,
  releaseAttempt,
  reserveAttempt,
} from "@vigia/auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { clientAddress, getAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import type { SetupFormState } from "./form-state";

const text = (value: FormDataEntryValue | null) => (typeof value === "string" ? value : "");

/** Creates the admin account of a fresh installation and signs them in. */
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
    await auth.api.signInEmail({
      body: { email: result.email, password },
      headers: await headers(),
    });
  } catch (error) {
    // The account exists; signing in by hand still works.
    console.error("Could not sign in after creating the admin account:", error);
    redirect("/login");
  }
  redirect("/");
}
