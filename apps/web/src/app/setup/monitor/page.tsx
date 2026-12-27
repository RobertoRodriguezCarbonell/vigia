import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AccountPage } from "@/components/account-page";
import { requireAdmin } from "@/lib/auth";
import { WIZARD_STEPS, wizardInProgress } from "@/lib/setup-wizard";
import { FirstMonitorForm } from "./first-monitor-form";

// Always rendered per request: it depends on who is asking.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Setup");
  return { title: t("title") };
}

/** The third step of the setup wizard: a first monitor, for whoever has just created the account. */
export default async function FirstMonitorPage() {
  await requireAdmin();
  // Only right after the account is created; later, monitors are added from the dashboard.
  if (!(await wizardInProgress())) redirect("/");
  const t = await getTranslations("Setup");

  return (
    <AccountPage
      eyebrow={t("step", { step: 3, total: WIZARD_STEPS })}
      title={t("monitor.title")}
      intro={t("monitor.intro")}
    >
      <FirstMonitorForm />
    </AccountPage>
  );
}
