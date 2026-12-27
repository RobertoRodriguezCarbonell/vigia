import { isIP } from "node:net";
import { type Database, schema } from "@vigia/db";
import { attachChannels, open, seal } from "@vigia/notify";
import { and, asc, eq, sql } from "drizzle-orm";
import {
  addressOf,
  type CheckRunner,
  checkRequestFor,
  hostAndPort,
  openConnection,
  runCheck,
  targetOf,
  withoutLogin,
} from "./check";
import { DNS_RECORD_TYPES, readDnsName, readExpectedValue } from "./dns";
import { firstHeartbeatDue, newHeartbeatToken } from "./heartbeat";
import { DEFAULT_ACCEPTED_STATUS_CODES, parseStatusCodes } from "./http";
import { closeOpenIncident } from "./incidents";
import { type CheckVerdict, judge, runSafely } from "./judge";
import { readPostgresConnection } from "./postgres";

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
export const MAX_PORT = 65535;
export const MAX_GRACE_SECONDS = 24 * 60 * 60;

export const monitorDefaults = {
  intervalSeconds: 60,
  timeoutSeconds: 10,
  retries: 2,
  certExpiryDays: 14,
  acceptedStatusCodes: DEFAULT_ACCEPTED_STATUS_CODES,
  graceSeconds: 60,
} as const;

/** What the user can fill in whatever the monitor checks. All of it has defaults. */
type CommonMonitorInput = {
  /** Defaults to the URL's host, or to the host and port. */
  name?: string;
  intervalSeconds?: number;
  timeoutSeconds?: number;
  /** How many more times a failed check is tried before the monitor counts as down. */
  retries?: number;
  /** A slower answer than this is degraded. Left out, no answer is too slow. */
  slowThresholdMs?: number;
  /** The channels that hear about this monitor. Ones that do not exist are ignored. */
  channelIds?: string[];
};

/** An HTTP monitor: only the URL is required. The type can be left out. */
export type HttpMonitorInput = CommonMonitorInput & {
  type?: "http";
  url: string;
  acceptedStatusCodes?: string;
  expectedText?: string;
  /** A certificate expiring within this many days is degraded. Zero never warns. */
  certExpiryDays?: number;
  /**
   * The login the address asks for, sent as basic authentication. A login
   * typed in the address itself (`https://user:password@site`) is moved here.
   * Leave the username out for an address that asks for none.
   */
  username?: string;
  /**
   * Stored encrypted. Left blank when changing a monitor that has one, the
   * saved one stays.
   */
  password?: string;
  /**
   * Whether the address is on a private network, so the check may go there.
   * An address that says so by itself (`localhost`, `10.0.0.5`) needs no
   * telling. Otherwise a check that ends up at a private address is refused.
   */
  allowPrivate?: boolean;
};

/** A TCP monitor: up while the port accepts connections. */
export type TcpMonitorInput = CommonMonitorInput & {
  type: "tcp";
  /** A host name or an IP address. */
  host: string;
  port: number;
};

/** A Postgres or a Redis monitor: up while the database lets Vigía in and answers. */
export type DatabaseMonitorInput = CommonMonitorInput & {
  type: "postgres" | "redis";
  /**
   * Where the database is and how to sign in, such as
   * `postgres://user:password@host:5432/database` or `redis://:password@host:6379`.
   * Stored encrypted. Left blank when changing a monitor, the saved one stays.
   */
  connectionString?: string;
};

/** A DNS monitor: up while the name has a record of that type with the expected value. */
export type DnsMonitorInput = CommonMonitorInput & {
  type: "dns";
  hostname: string;
  /** Defaults to A. */
  recordType?: string;
  /** What the record should say: an address, a name or a text, depending on its type. */
  expectedValue: string;
};

/**
 * A heartbeat monitor: up while something outside keeps calling its address.
 * `intervalSeconds` is how often that call is expected. It has no site to
 * name it after, so the name is required; and there is nothing to time out,
 * retry or find slow, so those settings are not read.
 */
export type HeartbeatMonitorInput = CommonMonitorInput & {
  type: "heartbeat";
  /** How late a call may be before the monitor counts as down. */
  graceSeconds?: number;
};

export type MonitorInput =
  | HttpMonitorInput
  | TcpMonitorInput
  | DatabaseMonitorInput
  | HeartbeatMonitorInput
  | DnsMonitorInput;

type FieldsOf<Input> = Input extends unknown ? Exclude<keyof Input, "type" | "channelIds"> : never;

/** The fields that can be refused. Channels are not one: unknown ones are just left out. */
export type MonitorField = FieldsOf<MonitorInput>;

export type CreateMonitorResult = { ok: true; id: string } | { ok: false; invalid: MonitorField[] };

/** What every monitor has, whatever it checks. */
type MonitorBase = {
  id: string;
  name: string;
  /**
   * Where it points, as one line that is safe to show: the URL, `tcp://host:port`,
   * or a connection string without its password.
   */
  address: string;
  intervalSeconds: number;
  timeoutSeconds: number;
  retries: number;
  slowThresholdMs: number | null;
  status: schema.MonitorStatus;
  lastCheckedAt: Date | null;
  lastLatencyMs: number | null;
  lastMessage: string | null;
};

export type HttpMonitor = MonitorBase & {
  type: "http";
  url: string;
  acceptedStatusCodes: string;
  expectedText: string | null;
  certExpiryDays: number;
  /** Who the check signs in as, or null when it does not sign in. The password is never handed out. */
  username: string | null;
  /**
   * Whether its owner said the address is inside a private network. An
   * address that is itself a private one needs no saying, and has none.
   */
  allowPrivate: boolean;
};

export type TcpMonitor = MonitorBase & { type: "tcp"; host: string; port: number };

/** Its connection string is never handed out: `address` is all there is to show. */
export type DatabaseMonitor = MonitorBase & { type: "postgres" | "redis" };

export type HeartbeatMonitor = MonitorBase & {
  type: "heartbeat";
  /** The last part of the address to call. Whoever has it can say the job ran. */
  token: string;
  graceSeconds: number;
  lastHeartbeatAt: Date | null;
};

export type DnsMonitor = MonitorBase & {
  type: "dns";
  hostname: string;
  recordType: schema.DnsRecordType;
  expectedValue: string;
};

export type Monitor = HttpMonitor | TcpMonitor | DatabaseMonitor | HeartbeatMonitor | DnsMonitor;

export type Check = {
  status: schema.CheckStatus;
  latencyMs: number | null;
  message: string;
  checkedAt: Date;
};

const MAX_NAME_LENGTH = 100;
const MAX_URL_LENGTH = 2000;
const MAX_HOST_LENGTH = 253;
const MAX_EXPECTED_TEXT_LENGTH = 1000;
const MAX_USERNAME_LENGTH = 200;
const MAX_PASSWORD_LENGTH = 500;

function parseHttpUrl(text: string): URL | null {
  if (text.length > MAX_URL_LENGTH || !URL.canParse(text)) return null;
  const url = new URL(text);
  // Written out, an address can be longer than it was typed: other alphabets take more room.
  if (url.href.length > MAX_URL_LENGTH) return null;
  return url.protocol === "http:" || url.protocol === "https:" ? url : null;
}

/**
 * Reads a host name or an IP address, and nothing else: no scheme, port or
 * path. Returns it as a connection wants it, an IPv6 address without brackets.
 */
function parseHost(text: string): string | null {
  const host = text.replace(/^\[(.*)\]$/, "$1");
  if (host === "" || host.length > MAX_HOST_LENGTH) return null;
  if (isIP(host)) return host;
  if (/[\s/?#@\\:[\]]/.test(host) || !URL.canParse(`http://${host}/`)) return null;
  // The URL parser knows which names are valid, and writes them one way.
  return new URL(`http://${host}/`).hostname || null;
}

const isWholeNumberBetween = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max;

type ParsedMonitor = schema.MonitorTarget & {
  name: string;
  intervalSeconds: number;
  timeoutSeconds: number;
  retries: number;
  slowThresholdMs: number | null;
  certExpiryDays: number;
};

type ParsedTarget = {
  /** Null when the fields that say where to look are not valid. */
  target: schema.MonitorTarget | null;
  /** What the monitor is called when the user gives it no name. */
  defaultName: string;
  certExpiryDays: number;
  invalid: MonitorField[];
};

function parseHttpTarget(input: HttpMonitorInput): ParsedTarget {
  const url = parseHttpUrl(input.url.trim());
  const acceptedStatusCodes =
    input.acceptedStatusCodes?.trim() || monitorDefaults.acceptedStatusCodes;
  const expectedText = input.expectedText?.trim() || null;
  const certExpiryDays = input.certExpiryDays ?? monitorDefaults.certExpiryDays;

  // A login typed in the address is taken out of it; the fields win when both are given.
  const inAddress = url ? withoutLogin(url.href) : null;
  const username = input.username?.trim() || inAddress?.login?.username || "";
  const password = input.username?.trim()
    ? (input.password ?? "")
    : input.password || inAddress?.login?.password || "";

  const invalid: MonitorField[] = [];
  if (!url) invalid.push("url");
  // Basic authentication joins the two with a colon, so the name cannot have one.
  if (username.length > MAX_USERNAME_LENGTH || username.includes(":")) invalid.push("username");
  // A password with nobody to sign in as, or one too long to be one.
  if ((username === "" && password !== "") || password.length > MAX_PASSWORD_LENGTH) {
    invalid.push(username === "" ? "username" : "password");
  }
  if (!parseStatusCodes(acceptedStatusCodes)) invalid.push("acceptedStatusCodes");
  if ((expectedText?.length ?? 0) > MAX_EXPECTED_TEXT_LENGTH) invalid.push("expectedText");
  if (!isWholeNumberBetween(certExpiryDays, 0, MAX_CERT_EXPIRY_DAYS)) {
    invalid.push("certExpiryDays");
  }
  return {
    target:
      url && inAddress && invalid.length === 0
        ? {
            type: "http",
            config: {
              url: inAddress.url,
              acceptedStatusCodes,
              expectedText,
              allowPrivate: input.allowPrivate === true,
              // Sealed as it was typed: the password is never stored in the clear.
              ...(username !== "" && { basicAuth: { username, password: seal(password) } }),
            },
          }
        : null,
    defaultName: url?.host ?? "",
    certExpiryDays,
    invalid,
  };
}

function parseTcpTarget(input: TcpMonitorInput): ParsedTarget {
  const host = parseHost(input.host.trim());
  const port = isWholeNumberBetween(input.port, 1, MAX_PORT) ? input.port : null;

  const invalid: MonitorField[] = [];
  if (host === null) invalid.push("host");
  if (port === null) invalid.push("port");
  const known = host !== null && port !== null;
  return {
    target: known ? { type: "tcp", config: { host, port } } : null,
    defaultName: known ? hostAndPort(host, port) : "",
    // A bare connection shows no certificate; the column still wants a value.
    certExpiryDays: monitorDefaults.certExpiryDays,
    invalid,
  };
}

/** How a connection string of each type may start. */
const CONNECTION_PROTOCOLS = {
  postgres: ["postgres:", "postgresql:"],
  redis: ["redis:", "rediss:"],
};

/** Whether the options of a Postgres connection string are ones the check understands. */
function canReadPostgresConnection(connectionString: string): boolean {
  try {
    readPostgresConnection(connectionString);
    return true;
  } catch {
    return false;
  }
}

function parseDatabaseTarget(input: DatabaseMonitorInput): ParsedTarget {
  const text = input.connectionString?.trim() ?? "";
  const url = text.length <= MAX_URL_LENGTH && URL.canParse(text) ? new URL(text) : null;
  const known =
    url !== null &&
    CONNECTION_PROTOCOLS[input.type].includes(url.protocol) &&
    url.hostname !== "" &&
    // Refused now, where it can be fixed, not on every check.
    (input.type !== "postgres" || canReadPostgresConnection(text))
      ? url
      : null;
  return {
    // Sealed as it was typed: the password in it is never stored in the clear.
    target: known && { type: input.type, config: { sealed: seal(text) } },
    defaultName: known?.host ?? "",
    certExpiryDays: monitorDefaults.certExpiryDays,
    invalid: known ? [] : ["connectionString"],
  };
}

function parseHeartbeatTarget(input: HeartbeatMonitorInput): ParsedTarget {
  const graceSeconds = input.graceSeconds ?? monitorDefaults.graceSeconds;

  const invalid: MonitorField[] = [];
  if (!input.name?.trim()) invalid.push("name");
  if (!isWholeNumberBetween(graceSeconds, 0, MAX_GRACE_SECONDS)) invalid.push("graceSeconds");
  return {
    target: { type: "heartbeat", config: { graceSeconds } },
    defaultName: "",
    certExpiryDays: monitorDefaults.certExpiryDays,
    invalid,
  };
}

function parseDnsTarget(input: DnsMonitorInput): ParsedTarget {
  const hostname = readDnsName(input.hostname);
  const recordType = DNS_RECORD_TYPES.find((known) => known === (input.recordType ?? "A")) ?? null;
  // What a value may be depends on the type, so without a type it cannot be judged.
  const expectedValue = recordType && readExpectedValue(recordType, input.expectedValue);

  const invalid: MonitorField[] = [];
  if (hostname === null) invalid.push("hostname");
  if (recordType === null) invalid.push("recordType");
  if (recordType !== null && expectedValue === null) invalid.push("expectedValue");
  const known = hostname !== null && recordType !== null && expectedValue !== null;
  return {
    target: known ? { type: "dns", config: { hostname, recordType, expectedValue } } : null,
    defaultName: hostname ?? "",
    certExpiryDays: monitorDefaults.certExpiryDays,
    invalid,
  };
}

function parseTarget(input: MonitorInput): ParsedTarget {
  switch (input.type) {
    case "dns":
      return parseDnsTarget(input);
    case "heartbeat":
      return parseHeartbeatTarget(input);
    case "tcp":
      return parseTcpTarget(input);
    case "postgres":
    case "redis":
      return parseDatabaseTarget(input);
    default:
      return parseHttpTarget(input);
  }
}

/** Fills in the defaults and checks every field. Whatever is left blank gets its default. */
function parseMonitorInput(
  input: MonitorInput,
): { ok: true; monitor: ParsedMonitor } | { ok: false; invalid: MonitorField[] } {
  const { target, defaultName, certExpiryDays, invalid } = parseTarget(input);
  const name = input.name?.trim() || defaultName;
  const intervalSeconds = input.intervalSeconds ?? monitorDefaults.intervalSeconds;
  // A heartbeat monitor waits to be called: nothing times out, is retried or is slow.
  const waits = input.type === "heartbeat";
  const timeoutSeconds = waits
    ? monitorDefaults.timeoutSeconds
    : (input.timeoutSeconds ?? monitorDefaults.timeoutSeconds);
  const retries = waits ? 0 : (input.retries ?? monitorDefaults.retries);
  const slowThresholdMs = waits ? null : (input.slowThresholdMs ?? null);

  if (name.length > MAX_NAME_LENGTH) invalid.push("name");
  if (!isWholeNumberBetween(intervalSeconds, MIN_INTERVAL_SECONDS, MAX_INTERVAL_SECONDS)) {
    invalid.push("intervalSeconds");
  }
  if (!isWholeNumberBetween(timeoutSeconds, MIN_TIMEOUT_SECONDS, MAX_TIMEOUT_SECONDS)) {
    invalid.push("timeoutSeconds");
  }
  if (!isWholeNumberBetween(retries, 0, MAX_RETRIES)) invalid.push("retries");
  if (
    slowThresholdMs !== null &&
    !isWholeNumberBetween(slowThresholdMs, MIN_SLOW_THRESHOLD_MS, MAX_SLOW_THRESHOLD_MS)
  ) {
    invalid.push("slowThresholdMs");
  }
  if (!target || invalid.length > 0) return { ok: false, invalid: inFormOrder(invalid) };

  return {
    ok: true,
    monitor: {
      ...target,
      name,
      intervalSeconds,
      timeoutSeconds,
      retries,
      slowThresholdMs,
      certExpiryDays,
    },
  };
}

const FIELD_ORDER: MonitorField[] = [
  "url",
  "host",
  "port",
  "username",
  "password",
  "connectionString",
  "hostname",
  "recordType",
  "expectedValue",
  "name",
  "intervalSeconds",
  "timeoutSeconds",
  "graceSeconds",
  "acceptedStatusCodes",
  "expectedText",
  "retries",
  "slowThresholdMs",
  "certExpiryDays",
];

/** The refused fields in the order a form shows them, whatever order they were checked in. */
const inFormOrder = (fields: MonitorField[]) =>
  FIELD_ORDER.filter((field) => fields.includes(field));

/**
 * When a monitor that starts being watched now is next looked at. A heartbeat
 * monitor gets its whole period and grace time before a call is missed; the
 * others are due for a check straight away.
 */
const firstLook = (monitor: ParsedMonitor, now: Date) =>
  monitor.type === "heartbeat" ? firstHeartbeatDue(monitor, now) : now;

/** Creates a monitor, due for its first check straight away. */
export async function createMonitor(
  db: Database,
  input: MonitorInput,
  options: { now?: Date } = {},
): Promise<CreateMonitorResult> {
  const now = options.now ?? new Date();
  const parsed = parseMonitorInput(input);
  if (!parsed.ok) return parsed;

  // One transaction: the first check may run at once, and must already find the channels.
  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(schema.monitors)
      .values({
        ...parsed.monitor,
        nextCheckAt: firstLook(parsed.monitor, now),
        heartbeatToken: parsed.monitor.type === "heartbeat" ? newHeartbeatToken() : null,
        createdAt: now,
      })
      .returning({ id: schema.monitors.id });
    const id = (created as { id: string }).id;
    await attachChannels(tx, id, input.channelIds ?? []);
    return { ok: true, id };
  });
}

export type UpdateMonitorResult =
  { ok: true } | { ok: false; invalid: MonitorField[] } | { ok: false; notFound: true };

/**
 * Replaces a monitor's settings, with the same rules and defaults as when it
 * was created. Its state, results and incidents stay, and so do its channels,
 * which are changed on their own. The new settings are tried on the next tick.
 */
export async function updateMonitor(
  db: Database,
  monitorId: string,
  input: MonitorInput,
  options: { now?: Date } = {},
): Promise<UpdateMonitorResult> {
  const now = options.now ?? new Date();
  const parsed = await parseWithSaved(db, monitorId, input);
  if (!parsed.ok) return parsed;
  if (!isMonitorId(monitorId)) return { ok: false, notFound: true };

  const updated = await db
    .update(schema.monitors)
    .set({
      ...parsed.monitor,
      nextCheckAt: firstLook(parsed.monitor, now),
      // Kept when the monitor already has one: the job that calls it should not have to change.
      ...(parsed.monitor.type === "heartbeat" && {
        heartbeatToken: sql`coalesce(${schema.monitors.heartbeatToken}, ${newHeartbeatToken()})`,
      }),
    })
    .where(eq(schema.monitors.id, monitorId))
    .returning({ id: schema.monitors.id });
  return updated.length > 0 ? { ok: true } : { ok: false, notFound: true };
}

/**
 * Deletes a monitor with its results, aggregates and incidents. Returns false
 * when there was no such monitor. Notifications already sent stay in the
 * history, which keeps the monitor's name.
 */
export async function deleteMonitor(db: Database, monitorId: string): Promise<boolean> {
  if (!isMonitorId(monitorId)) return false;
  const deleted = await db
    .delete(schema.monitors)
    .where(eq(schema.monitors.id, monitorId))
    .returning({ id: schema.monitors.id });
  return deleted.length > 0;
}

export type TestMonitorResult =
  { ok: true; check: CheckVerdict } | { ok: false; invalid: MonitorField[] };

/**
 * Tries settings out before they are saved: one check, judged as a real one
 * would be, and nothing stored. A single attempt, so the answer comes quickly:
 * a failure here is what the first of the monitor's attempts would see.
 */
export async function testMonitor(
  input: MonitorInput,
  options: {
    now?: Date;
    runCheck?: CheckRunner;
    /** The monitor being changed, so a connection string left blank is the one it has saved. */
    saved?: { db: Database; monitorId: string };
  } = {},
): Promise<TestMonitorResult> {
  const { saved } = options;
  const parsed = saved
    ? await parseWithSaved(saved.db, saved.monitorId, input)
    : parseMonitorInput(input);
  if (!parsed.ok) return parsed;

  const outcome = await runSafely(options.runCheck ?? runCheck, () =>
    checkRequestFor(parsed.monitor),
  );
  return { ok: true, check: judge(parsed.monitor, outcome, options.now ?? new Date()) };
}

/**
 * A connection string or a password is never shown back, so the form that
 * changes a monitor sends it blank unless it is typed again. Blank, it is the
 * one the monitor has saved, as long as the monitor is still of that type and
 * it can be read.
 *
 * A saved password is only for the site and the user it was saved for. When
 * the address now leads to another site, or the username is another, it is
 * not reused: `retype` says the password has to be typed again, so it is
 * neither sent elsewhere nor quietly lost.
 */
async function withSavedSecrets(
  db: Database,
  monitorId: string,
  input: MonitorInput,
): Promise<{ input: MonitorInput; retype: boolean }> {
  const asIs = { input, retype: false };
  const type = input.type ?? "http";
  if (type === "tcp" || type === "dns" || type === "heartbeat") return asIs;
  const typed =
    input.type === "postgres" || input.type === "redis"
      ? input.connectionString?.trim()
      : // Only a monitor that still signs in has a password to keep.
        (input as HttpMonitorInput).password || !(input as HttpMonitorInput).username?.trim();
  if (typed || !isMonitorId(monitorId)) return asIs;

  const [row] = await db
    .select({ type: schema.monitors.type, config: schema.monitors.config })
    .from(schema.monitors)
    .where(eq(schema.monitors.id, monitorId));
  const target = row && targetOf(row);
  if (!target || target.type !== type) return asIs;
  if (target.type === "http") {
    const password = savedPasswordOf(target.config);
    if (password === null) return asIs;
    // The saved address as it is: the limits on what may be typed are not for it.
    const before = URL.canParse(target.config.url) ? new URL(target.config.url) : null;
    const now = parseHttpUrl((input as HttpMonitorInput).url.trim());
    const savedUsername =
      target.config.basicAuth?.username ?? withoutLogin(target.config.url).login?.username;
    const sameUser = (input as HttpMonitorInput).username?.trim() === savedUsername;
    // A new address that cannot be read is refused on its own account. A saved
    // one that cannot be compared is not taken for the same site.
    const sameSite = !now || (before !== null && before.origin === now.origin);
    // The password is that user's, on that site: for another of either, it is asked for again.
    if (!sameSite || !sameUser) return { input, retype: true };
    return { input: { ...(input as HttpMonitorInput), password }, retype: false };
  }
  const connectionString = openConnection(target.config as schema.SealedMonitorConfig);
  if (connectionString === null) return asIs;
  return { input: { ...(input as DatabaseMonitorInput), connectionString }, retype: false };
}

/** Checks what was sent, with what is saved filled in where it was left blank. */
async function parseWithSaved(
  db: Database,
  monitorId: string,
  input: MonitorInput,
): Promise<ReturnType<typeof parseMonitorInput>> {
  const saved = await withSavedSecrets(db, monitorId, input);
  const parsed = parseMonitorInput(saved.input);
  if (!saved.retype) return parsed;
  const invalid: MonitorField[] = parsed.ok ? [] : parsed.invalid;
  return { ok: false, invalid: inFormOrder([...invalid, "password"]) };
}

/** The password an HTTP monitor has saved, or null when it has none or it cannot be read. */
function savedPasswordOf(config: schema.HttpMonitorConfig): string | null {
  if (!config.basicAuth) return withoutLogin(config.url).login?.password ?? null;
  const password = open(config.basicAuth.password);
  return typeof password === "string" ? password : null;
}

const MONITOR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether the text can be a monitor's id. One that cannot matches nothing, and asking the database would be an error. */
export function isMonitorId(text: string): boolean {
  return MONITOR_ID.test(text);
}

type MonitorRow = typeof schema.monitors.$inferSelect;

function toMonitor(row: MonitorRow): Monitor {
  const base: MonitorBase = {
    id: row.id,
    name: row.name,
    address: addressOf(row),
    intervalSeconds: row.intervalSeconds,
    timeoutSeconds: row.timeoutSeconds,
    retries: row.retries,
    slowThresholdMs: row.slowThresholdMs,
    status: row.status,
    lastCheckedAt: row.lastCheckedAt,
    lastLatencyMs: row.lastLatencyMs,
    lastMessage: row.lastMessage,
  };
  const target = targetOf(row);
  switch (target.type) {
    case "http":
      return {
        ...base,
        type: "http",
        url: withoutLogin(target.config.url).url,
        acceptedStatusCodes: target.config.acceptedStatusCodes,
        expectedText: target.config.expectedText,
        username:
          target.config.basicAuth?.username ??
          withoutLogin(target.config.url).login?.username ??
          null,
        allowPrivate: target.config.allowPrivate === true,
        certExpiryDays: row.certExpiryDays,
      };
    case "tcp":
      return { ...base, type: "tcp", ...target.config };
    case "postgres":
    case "redis":
      return { ...base, type: target.type };
    case "dns":
      return { ...base, type: "dns", ...target.config };
    case "heartbeat":
      return {
        ...base,
        type: "heartbeat",
        token: row.heartbeatToken ?? "",
        graceSeconds: target.config.graceSeconds,
        lastHeartbeatAt: row.lastHeartbeatAt,
      };
  }
}

/** One monitor with its current state, or null when there is none with that id. */
export async function getMonitor(db: Database, monitorId: string): Promise<Monitor | null> {
  if (!isMonitorId(monitorId)) return null;
  const [row] = await db.select().from(schema.monitors).where(eq(schema.monitors.id, monitorId));
  return row ? toMonitor(row) : null;
}

/** Every monitor with its current state, oldest first. */
export async function listMonitors(db: Database): Promise<Monitor[]> {
  const rows = await db
    .select()
    .from(schema.monitors)
    .orderBy(asc(schema.monitors.createdAt), asc(schema.monitors.id));
  return rows.map(toMonitor);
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

/**
 * Puts a paused monitor back to work: pending, and due for a check straight
 * away. A heartbeat monitor gets its whole period and grace time again: no
 * call was expected while it was paused.
 */
export async function resumeMonitor(
  db: Database,
  monitorId: string,
  options: { now?: Date } = {},
): Promise<void> {
  const now = options.now ?? new Date();
  await db
    .update(schema.monitors)
    .set({
      status: "pending",
      nextCheckAt: sql`${now.toISOString()}::timestamptz + case
        when ${schema.monitors.type} = 'heartbeat' then make_interval(secs =>
          ${schema.monitors.intervalSeconds} + (${schema.monitors.config}->>'graceSeconds')::int)
        else interval '0' end`,
    })
    .where(and(eq(schema.monitors.id, monitorId), eq(schema.monitors.status, "paused")));
}
