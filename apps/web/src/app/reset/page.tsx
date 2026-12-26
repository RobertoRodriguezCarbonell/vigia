import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, readCode } from "@vigia/auth";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AccountPage } from "@/components/account-page";
import { ResetForm } from "./reset-form";

// Always rendered per request: it exists only while a reset code is configured.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Reset");
  return { title: t("title") };
}

/** Where a lost password is replaced, for installations with no shell to run a command in. */
export default async function ResetPage() {
  if (readCode(process.env.VIGIA_RESET_CODE) === null) notFound();
  const t = await getTranslations("Reset");

  return (
    <AccountPage title={t("title")} intro={t("intro")}>
      <ResetForm minPasswordLength={MIN_PASSWORD_LENGTH} maxPasswordLength={MAX_PASSWORD_LENGTH} />
    </AccountPage>
  );
}
