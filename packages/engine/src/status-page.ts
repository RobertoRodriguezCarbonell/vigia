import { type Database, schema } from "@vigia/db";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { startOfUtcDay } from "./maintenance";
import { isMonitorId } from "./monitors";

const DAY_MS = 24 * 60 * 60 * 1000;
/** How far back the page looks: its bars and its incidents. */
export const STATUS_PAGE_DAYS = 90;
/** The most incidents the page lists. */
const MAX_INCIDENTS = 20;

export const MAX_STATUS_PAGE_NAME_LENGTH = 60;
/** A logo is shown small; one this size is already more than it needs. */
export const MAX_LOGO_BYTES = 256 * 1024;

const { checkResults, dailyAggregates, incidents, monitors, statusPage } = schema;

/** What the owner sets about the status page. */
export type StatusPageSettings = {
  enabled: boolean;
  /** Empty until the owner names the page. */
  name: string;
  /** Changes whenever the logo does, or null when there is none. */
  logoVersion: string | null;
  /** The monitors the page lists. */
  monitorIds: string[];
};

/** A number that changes whenever the logo does, for browsers to know when to fetch it again. */
const versionOf = (logoUpdatedAt: Date | null) => String(logoUpdatedAt?.getTime() ?? 0);

export async function getStatusPageSettings(db: Database): Promise<StatusPageSettings> {
  const [[row], listed] = await Promise.all([
    db
      .select({
        enabled: statusPage.enabled,
        name: statusPage.name,
        // Not the logo itself: only whether there is one.
        hasLogo: sql<boolean>`${statusPage.logo} is not null`,
        logoUpdatedAt: statusPage.logoUpdatedAt,
      })
      .from(statusPage)
      .limit(1),
    db
      .select({ id: monitors.id })
      .from(monitors)
      .where(eq(monitors.onStatusPage, true))
      .orderBy(asc(monitors.createdAt), asc(monitors.id)),
  ]);
  return {
    enabled: row?.enabled ?? false,
    name: row?.name ?? "",
    logoVersion: row?.hasLogo ? versionOf(row.logoUpdatedAt) : null,
    monitorIds: listed.map((monitor) => monitor.id),
  };
}

export type StatusPageInput = {
  enabled: boolean;
  name: string;
  /** The monitors the page lists. Ones that do not exist are ignored. */
  monitorIds: string[];
};

export type SaveStatusPageResult = { ok: true } | { ok: false; invalid: "name"[] };

/**
 * Saves whether the page is on, what it is called and which monitors it
 * lists: those given, and no others.
 */
export async function saveStatusPage(
  db: Database,
  input: StatusPageInput,
): Promise<SaveStatusPageResult> {
  const name = input.name.trim();
  if (name.length > MAX_STATUS_PAGE_NAME_LENGTH) return { ok: false, invalid: ["name"] };
  const listed = input.monitorIds.filter(isMonitorId);

  await db.transaction(async (tx) => {
    await tx
      .insert(statusPage)
      .values({ id: 1, enabled: input.enabled, name })
      .onConflictDoUpdate({ target: statusPage.id, set: { enabled: input.enabled, name } });
    await tx.update(monitors).set({
      onStatusPage: listed.length > 0 ? sql`${inArray(monitors.id, listed)}` : sql`false`,
    });
  });
  return { ok: true };
}

/** What kind of image the bytes are, going by how they start. Null when it is none a logo can be. */
export function sniffLogoType(bytes: Uint8Array): schema.LogoType | null {
  const startsWith = (signature: number[], at = 0) =>
    signature.every((byte, index) => bytes[at + index] === byte);
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith([0x47, 0x49, 0x46, 0x38])) return "image/gif";
  // "RIFF", four bytes of length, "WEBP".
  if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) {
    return "image/webp";
  }
  return null;
}

export type SetLogoResult = { ok: true } | { ok: false; reason: "tooLarge" | "notAnImage" };

/**
 * Sets the logo of the status page, or removes it when given null. Only what
 * really is a PNG, JPEG, GIF or WebP image is taken: an SVG can carry scripts,
 * and this file is served to anyone.
 */
export async function setStatusPageLogo(
  db: Database,
  bytes: Uint8Array | null,
  options: { now?: Date } = {},
): Promise<SetLogoResult> {
  const now = options.now ?? new Date();
  let logo: { logo: string | null; logoType: schema.LogoType | null } = {
    logo: null,
    logoType: null,
  };
  if (bytes !== null) {
    if (bytes.byteLength > MAX_LOGO_BYTES) return { ok: false, reason: "tooLarge" };
    const logoType = sniffLogoType(bytes);
    if (logoType === null) return { ok: false, reason: "notAnImage" };
    logo = { logo: Buffer.from(bytes).toString("base64"), logoType };
  }
  const values = { ...logo, logoUpdatedAt: now };
  await db
    .insert(statusPage)
    .values({ id: 1, ...values })
    .onConflictDoUpdate({ target: statusPage.id, set: values });
  return { ok: true };
}

export type StatusPageLogo = { type: schema.LogoType; bytes: Uint8Array; version: string };

/**
 * The logo, for whoever is shown the page. Null when there is none. With
 * `publicOnly`, also null while the page is off: nothing of it is public then.
 */
export async function getStatusPageLogo(
  db: Database,
  options: { publicOnly?: boolean } = {},
): Promise<StatusPageLogo | null> {
  const [row] = await db.select().from(statusPage).limit(1);
  if (!row?.logo || !row.logoType) return null;
  if (options.publicOnly && !row.enabled) return null;
  return {
    type: row.logoType,
    bytes: Buffer.from(row.logo, "base64"),
    version: versionOf(row.logoUpdatedAt),
  };
}

/** What a monitor's checks added up to on one UTC day. No checks is no data: neither up nor down. */
export type StatusDay = {
  /** YYYY-MM-DD. */
  day: string;
  checks: number;
  /** The checks that found it down. */
  failures: number;
};

export type PublicService = {
  id: string;
  name: string;
  status: schema.MonitorStatus;
  /** The last 90 days, oldest first; the last one is today so far. */
  days: StatusDay[];
  /** The share of those days' checks that did not find it down, or null with no checks. */
  availability: number | null;
};

export type PublicIncident = {
  /** The service that was down. */
  service: string;
  startedAt: Date;
  /** Null while it is still down. */
  resolvedAt: Date | null;
  durationSeconds: number | null;
};

/**
 * What the public status page shows, and nothing more: no addresses and no
 * messages from the checks, which could say more about the installation than
 * its owner meant to publish.
 */
export type PublicStatus = {
  name: string;
  logoVersion: string | null;
  services: PublicService[];
  /** Outages of the listed services in the last 90 days, newest first. */
  incidents: PublicIncident[];
};

/** The public status page as it is now, or null while it is off. */
export async function getPublicStatus(
  db: Database,
  options: { now?: Date } = {},
): Promise<PublicStatus | null> {
  const now = options.now ?? new Date();
  const [page] = await db.select().from(statusPage).limit(1);
  if (!page?.enabled) return null;

  const listed = await db
    .select({ id: monitors.id, name: monitors.name, status: monitors.status })
    .from(monitors)
    .where(eq(monitors.onStatusPage, true))
    .orderBy(asc(monitors.createdAt), asc(monitors.id));
  const ids = listed.map((monitor) => monitor.id);
  const base = {
    name: page.name,
    logoVersion: page.logo ? versionOf(page.logoUpdatedAt) : null,
  };
  if (ids.length === 0) return { ...base, services: [], incidents: [] };

  const today = startOfUtcDay(now);
  const first = new Date(today.getTime() - (STATUS_PAGE_DAYS - 1) * DAY_MS);
  const dayOf = (date: Date) => date.toISOString().slice(0, 10);

  const [finished, todaySoFar, outages] = await Promise.all([
    db
      .select({
        monitorId: dailyAggregates.monitorId,
        day: dailyAggregates.day,
        checks: dailyAggregates.checks,
        failures: dailyAggregates.failures,
      })
      .from(dailyAggregates)
      .where(and(inArray(dailyAggregates.monitorId, ids), gte(dailyAggregates.day, dayOf(first)))),
    db
      .select({
        monitorId: checkResults.monitorId,
        checks: sql<number>`count(*)::integer`,
        failures: sql<number>`(count(*) filter (where ${checkResults.status} = 'down'))::integer`,
      })
      .from(checkResults)
      .where(and(inArray(checkResults.monitorId, ids), gte(checkResults.checkedAt, today)))
      .groupBy(checkResults.monitorId),
    db
      .select({
        monitorId: incidents.monitorId,
        startedAt: incidents.startedAt,
        resolvedAt: incidents.resolvedAt,
        durationSeconds: incidents.durationSeconds,
      })
      .from(incidents)
      .where(and(inArray(incidents.monitorId, ids), gte(incidents.startedAt, first)))
      .orderBy(desc(incidents.startedAt), desc(incidents.id))
      .limit(MAX_INCIDENTS),
  ]);

  const tallies = new Map<string, { checks: number; failures: number }>();
  for (const { monitorId, day, checks, failures } of finished) {
    tallies.set(`${monitorId} ${day}`, { checks, failures });
  }
  // Today's results win: its aggregate, if there is one already, is not final.
  for (const { monitorId, checks, failures } of todaySoFar) {
    tallies.set(`${monitorId} ${dayOf(today)}`, { checks, failures });
  }

  const names = new Map(listed.map((monitor) => [monitor.id, monitor.name]));
  return {
    ...base,
    services: listed.map((monitor) => {
      const days = Array.from({ length: STATUS_PAGE_DAYS }, (_, offset): StatusDay => {
        const day = dayOf(new Date(first.getTime() + offset * DAY_MS));
        return { day, ...(tallies.get(`${monitor.id} ${day}`) ?? { checks: 0, failures: 0 }) };
      });
      const checks = days.reduce((sum, day) => sum + day.checks, 0);
      const failures = days.reduce((sum, day) => sum + day.failures, 0);
      return {
        ...monitor,
        days,
        availability: checks === 0 ? null : (checks - failures) / checks,
      };
    }),
    incidents: outages.map(({ monitorId, ...incident }) => ({
      service: names.get(monitorId) ?? "",
      ...incident,
    })),
  };
}
