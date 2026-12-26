import { MIN_CODE_LENGTH, readCode } from "@vigia/auth";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AccountPage, SetupProblem } from "@/components/account-page";
import { getAccess } from "@/lib/auth";
import { LoginForm } from "./login-form";

// Always rendered per request: it depends on who is asking.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Login");
  return { title: t("title") };
}

export default async function LoginPage(props: {
  searchParams: Promise<{ reset?: string | string[] }>;
}) {
  const [t, tProblems, access, searchParams] = await Promise.all([
    getTranslations("Login"),
    getTranslations("AccessProblems"),
    getAccess(),
    props.searchParams,
  ]);
  if (access.state === "signedIn") redirect("/");
  if (access.state === "noAdmin") redirect("/setup");

  const canReset = readCode(process.env.VIGIA_RESET_CODE) !== null;

  return (
    <AccountPage title={t("title")} intro={t("intro")}>
      {searchParams.reset === "done" && (
        <p role="status" className="rounded-md border border-line px-4 py-3 text-sm">
          {t("passwordChanged")}
        </p>
      )}
      {access.state === "unavailable" ? (
        <SetupProblem
          title={tProblems(`${access.problem}.title`)}
          help={tProblems(`${access.problem}.help`, { minCodeLength: MIN_CODE_LENGTH })}
        />
      ) : (
        <LoginForm />
      )}
      {canReset && (
        <p className="text-sm text-muted">
          <Link href="/reset" className="underline hover:text-ink">
            {t("resetLink")}
          </Link>
        </p>
      )}
    </AccountPage>
  );
}
