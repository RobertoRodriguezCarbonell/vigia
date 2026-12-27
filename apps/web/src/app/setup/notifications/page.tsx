import { listMonitors } from "@vigia/engine";
import { MAX_CHANNEL_NAME_LENGTH, MAX_EMAIL_RECIPIENTS } from "@vigia/notify";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AccountPage } from "@/components/account-page";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { WIZARD_STEPS, wizardInProgress } from "@/lib/setup-wizard";
import { ChannelForm } from "../../notifications/channel-form";
import type { MonitorOption } from "../../notifications/monitor-checkboxes";
import { addFirstChannel, skipFirstChannel } from "./actions";

// Always rendered per request: it lists the monitors that exist right now.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Setup");
  return { title: t("title") };
}

/** The monitors the channel can hear about: the one just added, usually. None when they cannot be read. */
async function readMonitors(): Promise<MonitorOption[]> {
  const db = getDb();
  if (!db) return [];
  try {
    return (await listMonitors(db)).map(({ id, name }) => ({ id, name }));
  } catch (error) {
    console.error("Could not read the monitors:", error);
    return [];
  }
}

/** The last step of the setup wizard: a notification channel, or none for now. */
export default async function FirstChannelPage() {
  await requireAdmin();
  // Only right after the account is created; later, channels are added under Notifications.
  if (!(await wizardInProgress())) redirect("/");
  const [t, monitors] = await Promise.all([getTranslations("Setup"), readMonitors()]);

  return (
    <AccountPage
      eyebrow={t("step", { step: 4, total: WIZARD_STEPS })}
      title={t("notifications.title")}
      intro={t("notifications.intro")}
    >
      <form action={skipFirstChannel}>
        <button type="submit" className="rounded-md border border-line px-4 py-2 font-medium">
          {t("notifications.skip")}
        </button>
      </form>
      <ChannelForm
        monitors={monitors}
        maxNameLength={MAX_CHANNEL_NAME_LENGTH}
        maxRecipients={MAX_EMAIL_RECIPIENTS}
        action={addFirstChannel}
        submitLabel={t("notifications.submit")}
      />
    </AccountPage>
  );
}
