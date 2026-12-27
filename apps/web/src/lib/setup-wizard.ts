import { cookies } from "next/headers";

/**
 * Marks the browser that has just created the admin account, so the steps of
 * the setup wizard that come after it are offered there and nowhere else:
 * later, the same things are done from their own screens.
 */
const WIZARD_COOKIE = "vigia_setup";
const ONE_DAY_IN_SECONDS = 60 * 60 * 24;
/** The steps of the wizard, for "step 2 of 4". */
export const WIZARD_STEPS = 4;

/** Called when the account is created: the rest of the wizard follows. */
export async function startWizard(): Promise<void> {
  (await cookies()).set(WIZARD_COOKIE, "1", {
    maxAge: ONE_DAY_IN_SECONDS,
    httpOnly: true,
    sameSite: "lax",
    path: "/setup",
  });
}

/** Called at the last step, taken or skipped: the wizard does not come back. */
export async function finishWizard(): Promise<void> {
  (await cookies()).set(WIZARD_COOKIE, "", { maxAge: 0, path: "/setup" });
}

/** Whether this browser is in the middle of the wizard. */
export async function wizardInProgress(): Promise<boolean> {
  return (await cookies()).get(WIZARD_COOKIE)?.value === "1";
}
