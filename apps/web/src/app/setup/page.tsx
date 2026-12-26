import { MAX_PASSWORD_LENGTH, MIN_CODE_LENGTH, MIN_PASSWORD_LENGTH, readCode } from "@vigia/auth";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AccountPage, SetupProblem } from "@/components/account-page";
import { getAccess } from "@/lib/auth";
import { SetupForm } from "./setup-form";

// Always rendered per request: it depends on whether the account exists yet.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Setup");
  return { title: t("title") };
}

/** The first screen of a fresh installation: whoever has the setup code creates the admin account. */
export default async function SetupPage() {
  const [t, tProblems, access] = await Promise.all([
    getTranslations("Setup"),
    getTranslations("AccessProblems"),
    getAccess(),
  ]);
  if (access.state === "signedIn") redirect("/");
  if (access.state === "signedOut") redirect("/login");

  const problem =
    access.state === "unavailable"
      ? access.problem
      : readCode(process.env.VIGIA_SETUP_CODE) === null
        ? "setupCode"
        : null;

  return (
    <AccountPage title={t("title")} intro={t("intro")}>
      {problem ? (
        <SetupProblem
          title={tProblems(`${problem}.title`)}
          help={tProblems(`${problem}.help`, { minCodeLength: MIN_CODE_LENGTH })}
        />
      ) : (
        <SetupForm
          minPasswordLength={MIN_PASSWORD_LENGTH}
          maxPasswordLength={MAX_PASSWORD_LENGTH}
        />
      )}
    </AccountPage>
  );
}
