"use server";

import { APIError } from "better-auth/api";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth";
import type { LoginFormState } from "./form-state";

const text = (value: FormDataEntryValue | null) => (typeof value === "string" ? value : "");

/** Signs the admin in, or says the email and password do not match without saying which. */
export async function signIn(
  _previous: LoginFormState,
  formData: FormData,
): Promise<LoginFormState> {
  const email = text(formData.get("email")).trim();
  const auth = await getAuth();
  if (!auth) return { email, problem: "notAvailable" };

  try {
    await auth.api.signInEmail({
      body: { email: email.toLowerCase(), password: text(formData.get("password")) },
      headers: await headers(),
    });
  } catch (error) {
    // Better Auth answers a wrong email or password, or a malformed one, with a 4xx.
    if (error instanceof APIError && error.statusCode < 500) {
      return { email, problem: "wrongCredentials" };
    }
    console.error("Could not sign in:", error);
    return { email, problem: "notAvailable" };
  }
  redirect("/");
}
