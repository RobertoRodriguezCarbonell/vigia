"use server";

import {
  codesMatch,
  readCode,
  recordFailedAttempt,
  resetAdminPassword,
  tooManyAttempts,
} from "@vigia/auth";
import { redirect } from "next/navigation";
import { clientAddress } from "@/lib/auth";
import { getDb } from "@/lib/db";
import type { ResetFormState } from "./form-state";

const text = (value: FormDataEntryValue | null) => (typeof value === "string" ? value : "");

/**
 * Gives the admin a new password. Only whoever can set VIGIA_RESET_CODE on the
 * server can do it, which is the proof that they run the installation.
 */
export async function resetPassword(
  _previous: ResetFormState,
  formData: FormData,
): Promise<ResetFormState> {
  const expectedCode = readCode(process.env.VIGIA_RESET_CODE);
  const db = getDb();
  // Without a reset code there is no reset at all, whatever was typed.
  if (expectedCode === null || !db) return { problem: "notSaved" };

  let result: Awaited<ReturnType<typeof resetAdminPassword>>;
  try {
    const client = await clientAddress();
    if (await tooManyAttempts(db, "reset", client)) return { problem: "tooManyAttempts" };
    if (!codesMatch(text(formData.get("code")), expectedCode)) {
      await recordFailedAttempt(db, "reset", client);
      return { problem: "wrongCode" };
    }
    result = await resetAdminPassword(db, text(formData.get("password")));
  } catch (error) {
    console.error("Could not reset the password:", error);
    return { problem: "notSaved" };
  }
  if (!result.ok) {
    if (result.reason === "invalidPassword") return { problem: "invalidPassword" };
    // No account yet: there is nothing to reset, only to set up.
    redirect("/setup");
  }
  redirect("/login?reset=done");
}
