import {
  DEFAULT_RETENTION_DAYS,
  type EngineStatus,
  effectiveInterval,
  getEngineStatus,
  getSettings,
  listMonitors,
  type Settings,
} from "@vigia/engine";
import { cache } from "react";
import type { Locale } from "@/i18n/locale";
import { getDb } from "./db";
import { checkTickAccess } from "./tick-access";

/** What the admin set for the installation, or null when the database cannot say. Asked at most once per request. */
const readSettings = cache(async (): Promise<Settings | null> => {
  const db = getDb();
  if (!db) return null;
  try {
    return await getSettings(db);
  } catch (error) {
    console.error("Could not read the installation settings:", error);
    return null;
  }
});

/**
 * The language the admin set for the installation, or null when there is none
 * or the database cannot say.
 */
export async function readDefaultLocale(): Promise<Locale | null> {
  return (await readSettings())?.defaultLocale ?? null;
}

/** How many days check results are kept; the default when the database cannot say. */
export async function readRetentionDays(): Promise<number> {
  return (await readSettings())?.retentionDays ?? DEFAULT_RETENTION_DAYS;
}

export type EngineReport = EngineStatus & {
  /** How many monitors ask to be checked more often than the engine runs. */
  slowerMonitors: number;
  /** Whether a request with the secret can run a tick. */
  tickEndpointOn: boolean;
};

/** How the engine is doing, or null when the database cannot say. */
export async function readEngineReport(): Promise<EngineReport | null> {
  const db = getDb();
  if (!db) return null;
  try {
    const [status, monitors] = await Promise.all([getEngineStatus(db), listMonitors(db)]);
    const slowerMonitors = monitors.filter(
      (monitor) =>
        monitor.status !== "paused" &&
        effectiveInterval(monitor.intervalSeconds, status.cadenceSeconds).slower,
    ).length;
    // Asked without a secret: anything but "off" means one is configured.
    const probe = new Request("http://localhost/api/tick");
    const tickEndpointOn = checkTickAccess(probe, process.env.VIGIA_TICK_SECRET) !== "off";
    return { ...status, slowerMonitors, tickEndpointOn };
  } catch (error) {
    console.error("Could not read the engine status:", error);
    return null;
  }
}
