"use server";

import { recordFailedAttempt, tooManyAttempts } from "@vigia/auth";
import { APIError } from "better-auth/api";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { clientAddress, getAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import type { LoginFormState } from "./form-state";

const text = (value: FormDataEntryValue | null) => (typeof value === "string" ? value : "");

/** Signs the admin in, or says the email and password do not match without saying which. */
export async function signIn(
  _previous: LoginFormState,
  formData: FormData,
): Promise<LoginFormState> {
  const email = text(formData.get("email")).trim();
  const db = getDb();
  const auth = await getAuth();
  if (!db || !auth) return { email, problem: "notAvailable" };

  try {
    const client = await clientAddress();
    if (await tooManyAttempts(db, "signIn", client)) return { email, problem: "tooManyAttempts" };
    await auth.api.signInEmail({
      body: { email: email.toLowerCase(), password: text(formData.get("password")) },
      headers: await headers(),
    });
  } catch (error) {
    // Better Auth answers a wrong email or password, or a malformed one, with a 4xx.
    if (error instanceof APIError && error.statusCode < 500) {
      await recordFailedAttempt(db, "signIn", await clientAddress()).catch(console.error);
      return { email, problem: "wrongCredentials" };
    }
    console.error("Could not sign in:", error);
    return { email, problem: "notAvailable" };
  }
  redirect("/");
}
