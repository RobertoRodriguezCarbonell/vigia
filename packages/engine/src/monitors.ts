import { type Database, schema } from "@vigia/db";
import { attachChannels } from "@vigia/notify";
import { and, asc, eq } from "drizzle-orm";
import { DEFAULT_ACCEPTED_STATUS_CODES, parseStatusCodes } from "./http";
import { closeOpenIncident } from "./incidents";

/** The worker ticks every few seconds, so anything shorter would not be honoured. */
export const MIN_INTERVAL_SECONDS = 30;
export const MAX_INTERVAL_SECONDS = 24 * 60 * 60;
export const MIN_TIMEOUT_SECONDS = 1;
export const MAX_TIMEOUT_SECONDS = 60;
export const MAX_RETRIES = 5;
export const MIN_SLOW_THRESHOLD_MS = 1;
/** An answer slower than the longest timeout never arrives, so no threshold goes past it. */
export const MAX_SLOW_THRESHOLD_MS = MAX_TIMEOUT_SECONDS * 1000;
export const MAX_CERT_EXPIRY_DAYS = 365;

export const monitorDefaults = {
  intervalSeconds: 60,
  timeoutSeconds: 10,
  retries: 2,
  certExpiryDays: 14,
  acceptedStatusCodes: DEFAULT_ACCEPTED_STATUS_CODES,
} as const;

/** What the user fills in. Only the URL is required; the rest has defaults. */
export type MonitorInput = {
  url: string;
  /** Defaults to the URL's host. */
  name?: string;
  intervalSeconds?: number;
  timeoutSeconds?: number;
  acceptedStatusCodes?: string;
  expectedText?: string;
  /** How many more times a failed check is tried before the monitor counts as down. */
  retries?: number;
  /** A slower answer than this is degraded. Left out, no answer is too slow. */
  slowThresholdMs?: number;
  /** A certificate expiring within this many days is degraded. Zero never warns. */
  certExpiryDays?: number;
  /** The channels that hear about this monitor. Ones that do not exist are ignored. */
  channelIds?: string[];
};

/** The fields that can be refused. Channels are not one: unknown ones are just left out. */
export type MonitorField = Exclude<keyof MonitorInput, "channelIds">;

export type CreateMonitorResult = { ok: true; id: string } | { ok: false; invalid: MonitorField[] };

export type Monitor = {
  id: string;
  name: string;
  url: string;
  intervalSeconds: number;
  timeoutSeconds: number;
  acceptedStatusCodes: string;
  expectedText: string | null;
  retries: number;
  slowThresholdMs: number | null;
  certExpiryDays: number;
  status: schema.MonitorStatus;
  lastCheckedAt: Date | null;
  lastLatencyMs: number | null;
  lastMessage: string | null;
};

export type Check = {
  status: schema.CheckStatus;
  latencyMs: number | null;
  message: string;
  checkedAt: Date;
};

const MAX_NAME_LENGTH = 100;
const MAX_URL_LENGTH = 2000;
const MAX_EXPECTED_TEXT_LENGTH = 1000;

function parseHttpUrl(text: string): URL | null {
  if (text.length > MAX_URL_LENGTH || !URL.canParse(text)) return null;
  const url = new URL(text);
  return url.protocol === "http:" || url.protocol === "https:" ? url : null;
}

const isWholeNumberBetween = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max;

/** Creates an HTTP monitor, due for its first check straight away. */
export async function createMonitor(
  db: Database,
  input: MonitorInput,
  options: { now?: Date } = {},
): Promise<CreateMonitorResult> {
  const now = options.now ?? new Date();
  const url = parseHttpUrl(input.url.trim());
  const name = input.name?.trim() || url?.host || "";
  const intervalSeconds = input.intervalSeconds ?? monitorDefaults.intervalSeconds;
  const timeoutSeconds = input.timeoutSeconds ?? monitorDefaults.timeoutSeconds;
  const acceptedStatusCodes =
    input.acceptedStatusCodes?.trim() || monitorDefaults.acceptedStatusCodes;
  const expectedText = input.expectedText?.trim() || null;
  const retries = input.retries ?? monitorDefaults.retries;
  const slowThresholdMs = input.slowThresholdMs ?? null;
  const certExpiryDays = input.certExpiryDays ?? monitorDefaults.certExpiryDays;

  const invalid: MonitorField[] = [];
  if (!url) invalid.push("url");
  if (name.length > MAX_NAME_LENGTH) invalid.push("name");
  if (!isWholeNumberBetween(intervalSeconds, MIN_INTERVAL_SECONDS, MAX_INTERVAL_SECONDS)) {
    invalid.push("intervalSeconds");
  }
  if (!isWholeNumberBetween(timeoutSeconds, MIN_TIMEOUT_SECONDS, MAX_TIMEOUT_SECONDS)) {
    invalid.push("timeoutSeconds");
  }
  if (!parseStatusCodes(acceptedStatusCodes)) invalid.push("acceptedStatusCodes");
  if ((expectedText?.length ?? 0) > MAX_EXPECTED_TEXT_LENGTH) invalid.push("expectedText");
  if (!isWholeNumberBetween(retries, 0, MAX_RETRIES)) invalid.push("retries");
  if (
    slowThresholdMs !== null &&
    !isWholeNumberBetween(slowThresholdMs, MIN_SLOW_THRESHOLD_MS, MAX_SLOW_THRESHOLD_MS)
  ) {
    invalid.push("slowThresholdMs");
  }
  if (!isWholeNumberBetween(certExpiryDays, 0, MAX_CERT_EXPIRY_DAYS)) {
    invalid.push("certExpiryDays");
  }
  if (!url || invalid.length > 0) return { ok: false, invalid };

  // One transaction: the first check may run at once, and must already find the channels.
  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(schema.monitors)
      .values({
        name,
        type: "http",
        config: { url: url.href, acceptedStatusCodes, expectedText },
        intervalSeconds,
        timeoutSeconds,
        retries,
        slowThresholdMs,
        certExpiryDays,
        nextCheckAt: now,
        createdAt: now,
      })
      .returning({ id: schema.monitors.id });
    const id = (created as { id: string }).id;
    await attachChannels(tx, id, input.channelIds ?? []);
    return { ok: true, id };
  });
}

/** Every monitor with its current state, oldest first. */
export async function listMonitors(db: Database): Promise<Monitor[]> {
  const rows = await db
    .select()
    .from(schema.monitors)
    .orderBy(asc(schema.monitors.createdAt), asc(schema.monitors.id));
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    url: row.config.url,
    intervalSeconds: row.intervalSeconds,
    timeoutSeconds: row.timeoutSeconds,
    acceptedStatusCodes: row.config.acceptedStatusCodes,
    expectedText: row.config.expectedText,
    retries: row.retries,
    slowThresholdMs: row.slowThresholdMs,
    certExpiryDays: row.certExpiryDays,
    status: row.status,
    lastCheckedAt: row.lastCheckedAt,
    lastLatencyMs: row.lastLatencyMs,
    lastMessage: row.lastMessage,
  }));
}

/** The checks a monitor has run, oldest first. */
export async function listChecks(db: Database, monitorId: string): Promise<Check[]> {
  return db
    .select({
      status: schema.checkResults.status,
      latencyMs: schema.checkResults.latencyMs,
      message: schema.checkResults.message,
      checkedAt: schema.checkResults.checkedAt,
    })
    .from(schema.checkResults)
    .where(eq(schema.checkResults.monitorId, monitorId))
    .orderBy(asc(schema.checkResults.checkedAt), asc(schema.checkResults.id));
}

/**
 * Stops checking a monitor until it is resumed. An open incident is closed:
 * with nobody watching, the outage can no longer be said to go on.
 */
export async function pauseMonitor(
  db: Database,
  monitorId: string,
  options: { now?: Date } = {},
): Promise<void> {
  const now = options.now ?? new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(schema.monitors)
      .set({ status: "paused" })
      .where(eq(schema.monitors.id, monitorId));
    await closeOpenIncident(tx, monitorId, now);
  });
}

/** Puts a paused monitor back to work: pending, and due for a check straight away. */
export async function resumeMonitor(
  db: Database,
  monitorId: string,
  options: { now?: Date } = {},
): Promise<void> {
  const now = options.now ?? new Date();
  await db
    .update(schema.monitors)
    .set({ status: "pending", nextCheckAt: now })
    .where(and(eq(schema.monitors.id, monitorId), eq(schema.monitors.status, "paused")));
}
