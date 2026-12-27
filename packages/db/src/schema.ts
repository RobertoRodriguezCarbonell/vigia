import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/** One row per engine tick, whatever triggered it. */
export const ticks = pgTable(
  "ticks",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    source: text("source").notNull(),
    ranAt: timestamp("ran_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [index("ticks_ran_at_idx").on(table.ranAt)],
);

export type MonitorType = "http" | "tcp" | "postgres" | "redis" | "heartbeat" | "dns";

/**
 * `pending` until the first check finishes. `degraded` answers, but slowly or
 * with a certificate about to expire. `paused` is not checked at all.
 */
export type MonitorStatus = "pending" | "up" | "degraded" | "down" | "paused";

/** What a single check can conclude. */
export type CheckStatus = "up" | "degraded" | "down";

/** What an HTTP monitor needs to know, beyond what every monitor has. */
export type HttpMonitorConfig = {
  url: string;
  /** Codes and ranges separated by commas, as the user typed them: "200-299, 404". */
  acceptedStatusCodes: string;
  /** Text the response must contain, or null when any body will do. */
  expectedText: string | null;
  /**
   * The login the check sends as basic authentication, when the address asks
   * for one. The password is sealed like every stored credential. The address
   * itself never holds a login: one typed there is moved here.
   */
  basicAuth?: { username: string /** Sealed. */; password: string };
  /**
   * Whether its owner said the address is inside a private network, so the
   * check may go there. Only what was said: an address that is itself a
   * private one (`localhost`, `10.0.0.5`) is allowed without it, for as long
   * as that is the address.
   */
  allowPrivate?: boolean;
};

/** What a TCP monitor needs to know: where the port is. */
export type TcpMonitorConfig = {
  /** A host name or an IP address, without brackets. */
  host: string;
  port: number;
};

/**
 * What a Postgres or a Redis monitor needs to know: its connection string,
 * which holds a password, so it is stored encrypted. Sealed and opened with
 * the same key as the settings of the notification channels.
 */
export type SealedMonitorConfig = {
  sealed: string;
};

/**
 * What a heartbeat monitor needs to know. It checks nothing: something outside
 * calls its address when it has done its work, every `intervalSeconds`.
 */
export type HeartbeatMonitorConfig = {
  /** How late a call may be before the monitor counts as down. */
  graceSeconds: number;
};

export type DnsRecordType = "A" | "AAAA" | "CNAME" | "MX" | "TXT" | "NS";

/** What a DNS monitor needs to know: which record to ask for, and what it should say. */
export type DnsMonitorConfig = {
  /** The name asked about, in lower case and without a dot at the end. */
  hostname: string;
  recordType: DnsRecordType;
  /** Written the way answers are written, so the two can be compared. */
  expectedValue: string;
};

export type MonitorConfig =
  | HttpMonitorConfig
  | TcpMonitorConfig
  | SealedMonitorConfig
  | HeartbeatMonitorConfig
  | DnsMonitorConfig;

/** A monitor's type with the settings that go with it. The two columns are only ever written together. */
export type MonitorTarget =
  | { type: "http"; config: HttpMonitorConfig }
  | { type: "tcp"; config: TcpMonitorConfig }
  | { type: "postgres" | "redis"; config: SealedMonitorConfig }
  | { type: "heartbeat"; config: HeartbeatMonitorConfig }
  | { type: "dns"; config: DnsMonitorConfig };

export const monitors = pgTable(
  "monitors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    type: text("type").$type<MonitorType>().notNull(),
    config: jsonb("config").$type<MonitorConfig>().notNull(),
    intervalSeconds: integer("interval_seconds").notNull(),
    timeoutSeconds: integer("timeout_seconds").notNull(),
    /** How many more times a failed check is tried before the monitor counts as down. */
    retries: integer("retries").notNull().default(2),
    /** A slower answer than this is degraded. Null when no answer is too slow. */
    slowThresholdMs: integer("slow_threshold_ms"),
    /** A certificate expiring within this many days is degraded. Only HTTP monitors read one. */
    certExpiryDays: integer("cert_expiry_days").notNull().default(14),
    status: text("status").$type<MonitorStatus>().notNull().default("pending"),
    /**
     * A tick claims the monitor by pushing this into the future. For a
     * heartbeat monitor it is when the next call stops being on time.
     */
    nextCheckAt: timestamp("next_check_at", { withTimezone: true, mode: "date" }).notNull(),
    /**
     * Only heartbeat monitors have one: whoever calls the heartbeat address
     * with it is that monitor's job. Random, and unique among monitors.
     */
    heartbeatToken: text("heartbeat_token").unique(),
    /** Whether the public status page lists this monitor. */
    onStatusPage: boolean("on_status_page").notNull().default(false),
    /**
     * What the status page calls it, or null to use its name. A monitor that
     * was given no name is named after where it points, which is not for
     * publishing: such a monitor needs one of these to be listed.
     */
    statusPageName: text("status_page_name"),
    /** When the heartbeat address was last called. */
    lastHeartbeatAt: timestamp("last_heartbeat_at", { withTimezone: true, mode: "date" }),
    // The latest result, repeated here so listing monitors needs no join.
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true, mode: "date" }),
    lastLatencyMs: integer("last_latency_ms"),
    lastMessage: text("last_message"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [index("monitors_next_check_at_idx").on(table.nextCheckAt)],
);

/** One row per check that ran. */
export const checkResults = pgTable(
  "check_results",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    status: text("status").$type<CheckStatus>().notNull(),
    /** Null when there was no response to time. */
    latencyMs: integer("latency_ms"),
    message: text("message").notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    index("check_results_monitor_checked_at_idx").on(table.monitorId, table.checkedAt),
    // Aggregation and cleanup go through every monitor's results by age.
    index("check_results_checked_at_idx").on(table.checkedAt),
  ],
);

/**
 * What a monitor's checks added up to on one day, in UTC. Kept without limit:
 * it is what remains once the results themselves are deleted.
 */
export const dailyAggregates = pgTable(
  "daily_aggregates",
  {
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    /** The UTC day, as YYYY-MM-DD. */
    day: date("day", { mode: "string" }).notNull(),
    checks: integer("checks").notNull(),
    /** The checks that found the monitor down. Degraded ones are not failures. */
    failures: integer("failures").notNull(),
    /** Over the checks that got an answer. Null when none did. */
    latencyAvgMs: integer("latency_avg_ms"),
    latencyP95Ms: integer("latency_p95_ms"),
  },
  (table) => [primaryKey({ columns: [table.monitorId, table.day] })],
);

/** One row per confirmed outage: opened when a monitor goes down, closed when it stops being down. */
export const incidents = pgTable(
  "incidents",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    /** What the failing check said when the incident opened. */
    reason: text("reason").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }).notNull(),
    /** Null while the incident is open. */
    resolvedAt: timestamp("resolved_at", { withTimezone: true, mode: "date" }),
    durationSeconds: integer("duration_seconds"),
  },
  (table) => [
    index("incidents_monitor_started_at_idx").on(table.monitorId, table.startedAt),
    // A monitor has at most one open incident, even if two ticks race.
    uniqueIndex("incidents_one_open_per_monitor_idx")
      .on(table.monitorId)
      .where(sql`${table.resolvedAt} is null`),
  ],
);

export type ChannelType = "webhook" | "email" | "discord" | "slack" | "telegram";

/** Somewhere notifications are sent. Each type has its own adapter in `@vigia/notify`. */
export const notificationChannels = pgTable("notification_channels", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  type: text("type").$type<ChannelType>().notNull(),
  /**
   * The settings of the channel, encrypted: they hold passwords and addresses
   * that work as one. Sealed and opened with `seal` and `open` of `@vigia/notify`.
   */
  config: text("config").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
});

/** Which channels hear about which monitors. */
export const monitorChannels = pgTable(
  "monitor_channels",
  {
    monitorId: uuid("monitor_id")
      .notNull()
      .references(() => monitors.id, { onDelete: "cascade" }),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => notificationChannels.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.monitorId, table.channelId] }),
    index("monitor_channels_channel_id_idx").on(table.channelId),
  ],
);

/** The state changes worth telling someone about, and `test`: the user asking a channel to prove it works. */
export type NotificationEvent = "down" | "recovered" | "degraded" | "test";

/** What happened, as it was when it happened. Stored so every retry says the same thing. */
export type Notification = {
  event: NotificationEvent;
  /**
   * `url` is the monitor's address: for a TCP monitor, `tcp://host:port`; for a
   * database, its connection string without the password; for a heartbeat
   * monitor, just `heartbeat`, since its real address works as a password.
   */
  monitor: { id: string; name: string; type: MonitorType; url: string };
  status: CheckStatus;
  previousStatus: MonitorStatus;
  /** What the check said. */
  message: string;
  /** ISO 8601, in UTC. */
  occurredAt: string;
};

/**
 * `pending` until it is sent or given up on, so it also covers the wait
 * between retries. `failed` is final: every attempt was used up.
 */
export type DeliveryStatus = "pending" | "delivered" | "failed";

/** One row per notification per channel, with how sending it went. */
export const notificationDeliveries = pgTable(
  "notification_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => notificationChannels.id, { onDelete: "cascade" }),
    /** Null once the monitor is deleted, and for a test; the notification keeps the name. */
    monitorId: uuid("monitor_id").references(() => monitors.id, { onDelete: "set null" }),
    notification: jsonb("notification").$type<Notification>().notNull(),
    status: text("status").$type<DeliveryStatus>().notNull().default("pending"),
    /** How many times sending was tried. */
    attempts: integer("attempts").notNull().default(0),
    /** When to try next. A tick claims the delivery by pushing this into the future. */
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true, mode: "date" }).notNull(),
    /** Why the last attempt failed, or null if none has. */
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    index("notification_deliveries_due_idx").on(table.status, table.nextAttemptAt),
    index("notification_deliveries_channel_created_at_idx").on(table.channelId, table.createdAt),
  ],
);

/** The languages Vigía is translated into. */
export type InstanceLocale = "en" | "es";

/** What the admin configures for the whole installation. Always a single row. */
export const settings = pgTable(
  "settings",
  {
    id: integer("id").primaryKey().default(1),
    /** Null until the admin picks one; visitors then get their browser's language. */
    defaultLocale: text("default_locale").$type<InstanceLocale>(),
    /** How many days check results are kept before they are deleted. */
    retentionDays: integer("retention_days").notNull().default(30),
    /** When a tick last aggregated and cleaned up. A tick claims the next pass by moving this forward. */
    maintenanceRanAt: timestamp("maintenance_ran_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [check("settings_single_row", sql`${table.id} = 1`)],
);

/** The kinds of image a logo can be. Checked from the file itself, not from what it claims to be. */
export type LogoType = "image/png" | "image/jpeg" | "image/gif" | "image/webp";

/**
 * The public status page: whether it is on, and how it presents itself. Always
 * a single row. Which monitors it lists is said by each monitor.
 */
export const statusPage = pgTable(
  "status_page",
  {
    id: integer("id").primaryKey().default(1),
    /** Off until the owner turns it on: nothing is public by default. */
    enabled: boolean("enabled").notNull().default(false),
    /** What the page is called. Empty until the owner names it. */
    name: text("name").notNull().default(""),
    /** The logo, in base64, or null when there is none. Small enough to live here. */
    logo: text("logo"),
    logoType: text("logo_type").$type<LogoType>(),
    /** When the logo last changed, so browsers know to fetch the new one. */
    logoUpdatedAt: timestamp("logo_updated_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [check("status_page_single_row", sql`${table.id} = 1`)],
);

// The four tables below are the ones Better Auth reads and writes. Their
// property names are Better Auth's own; do not rename them.

const createdAt = () => timestamp("created_at", { withTimezone: true, mode: "date" }).notNull();
const updatedAt = () => timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull();

/** Someone who can sign in. Phase 1 has a single one, the admin, but nothing here limits it to one. */
export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** Always stored trimmed and in lower case. */
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** One row per browser the user is signed in from. */
export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("session_user_id_idx").on(table.userId)],
);

/** How a user signs in. The `credential` provider row holds the password hash. */
export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    password: text("password"),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
      mode: "date",
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
      mode: "date",
    }),
    scope: text("scope"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("account_user_id_idx").on(table.userId)],
);

/** Short-lived tokens Better Auth issues. Unused so far, but it expects the table. */
export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

/** What someone was trying when they got it wrong. */
export type AuthAttemptKind = "signIn" | "setup" | "reset";

/**
 * One row per wrong password or wrong code, kept only for a short window, so
 * guessing can be slowed down whichever server answers the request.
 */
export const authAttempts = pgTable(
  "auth_attempts",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    kind: text("kind").$type<AuthAttemptKind>().notNull(),
    /** The address the attempt came from, as far as the server can tell. */
    client: text("client").notNull(),
    attemptedAt: timestamp("attempted_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [index("auth_attempts_kind_attempted_at_idx").on(table.kind, table.attemptedAt)],
);
