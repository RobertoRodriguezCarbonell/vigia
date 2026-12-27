import { MAX_PASSWORD_LENGTH, MIN_CODE_LENGTH, MIN_PASSWORD_LENGTH, readCode } from "@vigia/auth";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { AccountPage, SetupProblem } from "@/components/account-page";
import { locales } from "@/i18n/locale";
import { getAccess } from "@/lib/auth";
import { WIZARD_STEPS } from "@/lib/setup-wizard";
import { chooseSetupLanguage } from "./actions";
import { SetupForm } from "./setup-form";

// Always rendered per request: it depends on whether the account exists yet.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Setup");
  return { title: t("title") };
}

/**
 * The start of the setup wizard, which a fresh installation shows until it
 * has its admin account: first the language, then the account, which only
 * whoever has the setup code can create.
 */
export default async function SetupPage(props: { searchParams: Promise<{ step?: string }> }) {
  const [t, tProblems, tLanguages, access, locale, query] = await Promise.all([
    getTranslations("Setup"),
    getTranslations("AccessProblems"),
    getTranslations("LanguageSwitcher"),
    getAccess(),
    getLocale(),
    props.searchParams,
  ]);
  if (access.state === "signedIn") redirect("/");
  if (access.state === "signedOut") redirect("/login");

  const problem =
    access.state === "unavailable"
      ? access.problem
      : readCode(process.env.VIGIA_SETUP_CODE) === null
        ? "setupCode"
        : null;
  const step = query.step === "account" ? "account" : "language";
  const eyebrow = (number: number) => t("step", { step: number, total: WIZARD_STEPS });

  // What has to be fixed first is said at once, in whichever language the browser asked for.
  if (problem) {
    return (
      <AccountPage title={t("account.title")} intro={t("account.intro")}>
        <SetupProblem
          title={tProblems(`${problem}.title`)}
          help={tProblems(`${problem}.help`, { minCodeLength: MIN_CODE_LENGTH })}
        />
      </AccountPage>
    );
  }

  if (step === "language") {
    return (
      <AccountPage eyebrow={eyebrow(1)} title={t("language.title")} intro={t("language.intro")}>
        <form action={chooseSetupLanguage} className="flex flex-col gap-3">
          {locales.map((option) => (
            <button
              key={option}
              type="submit"
              name="locale"
              value={option}
              lang={option}
              // The one the page is in now comes first to the eye, but either is one click.
              className={`rounded-md border px-4 py-3 text-left font-medium ${option === locale ? "border-ink" : "border-line"}`}
            >
              {tLanguages(option)}
            </button>
          ))}
        </form>
      </AccountPage>
    );
  }

  return (
    <AccountPage eyebrow={eyebrow(2)} title={t("account.title")} intro={t("account.intro")}>
      <SetupForm minPasswordLength={MIN_PASSWORD_LENGTH} maxPasswordLength={MAX_PASSWORD_LENGTH} />
    </AccountPage>
  );
}
