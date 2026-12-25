import { getEngineStatus } from "@vigia/engine";
import { getFormatter, getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/language-switcher";
import { getDb } from "@/lib/db";

// Always rendered per request: it shows live status.
export const dynamic = "force-dynamic";

type Installation =
  { database: "unreachable" } | { database: "connected"; lastTickAt: Date | null };

async function readInstallation(): Promise<Installation> {
  const db = getDb();
  if (!db) return { database: "unreachable" };
  try {
    const { lastTickAt } = await getEngineStatus(db);
    return { database: "connected", lastTickAt };
  } catch (error) {
    console.error("Could not read the installation status:", error);
    return { database: "unreachable" };
  }
}

export default async function HomePage() {
  const [t, format, installation] = await Promise.all([
    getTranslations("Home"),
    getFormatter(),
    readInstallation(),
  ]);
  const connected = installation.database === "connected";
  const lastTickAt = connected ? installation.lastTickAt : null;

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col px-6 py-8">
      <header className="flex items-center justify-between">
        <span className="font-mono text-sm tracking-widest uppercase">Vigía</span>
        <LanguageSwitcher />
      </header>

      <main className="flex flex-1 flex-col justify-center gap-10 py-16">
        <div className="flex flex-col gap-3">
          <h1 className="text-4xl font-semibold tracking-tight text-balance">{t("tagline")}</h1>
          <p className="text-muted">{t("intro")}</p>
        </div>

        <dl className="divide-y divide-line border-y border-line">
          <StatusRow
            label={t("database")}
            tone={connected ? "up" : "down"}
            value={connected ? t("databaseConnected") : t("databaseUnreachable")}
            help={connected ? undefined : t("databaseHelp")}
          />
          {connected && (
            <StatusRow
              label={t("engine")}
              tone={lastTickAt ? "up" : "pending"}
              value={
                lastTickAt
                  ? t("engineLastRan", { when: format.relativeTime(lastTickAt) })
                  : t("engineNeverRan")
              }
              help={lastTickAt ? undefined : t("engineHelp")}
            />
          )}
        </dl>
      </main>
    </div>
  );
}

const toneClass = { up: "bg-up", down: "bg-down", pending: "bg-pending" } as const;

function StatusRow(props: {
  label: string;
  value: string;
  tone: keyof typeof toneClass;
  help?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-6 py-4">
      <dt className="text-muted">{props.label}</dt>
      <dd className="flex flex-col items-end gap-1 text-right">
        <span className="flex items-center gap-2 font-medium">
          <span aria-hidden className={`size-2 rounded-full ${toneClass[props.tone]}`} />
          {props.value}
        </span>
        {props.help && <span className="text-sm text-muted">{props.help}</span>}
      </dd>
    </div>
  );
}
