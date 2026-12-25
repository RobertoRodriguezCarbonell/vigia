import { sql } from "drizzle-orm";
import {
  bigserial,
  check,
  index,
  integer,
  jsonb,
  pgTable,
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

export type MonitorType = "http";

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
};

export const monitors = pgTable(
  "monitors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    type: text("type").$type<MonitorType>().notNull(),
    config: jsonb("config").$type<HttpMonitorConfig>().notNull(),
    intervalSeconds: integer("interval_seconds").notNull(),
    timeoutSeconds: integer("timeout_seconds").notNull(),
    /** How many more times a failed check is tried before the monitor counts as down. */
    retries: integer("retries").notNull().default(2),
    /** A slower answer than this is degraded. Null when no answer is too slow. */
    slowThresholdMs: integer("slow_threshold_ms"),
    /** A certificate expiring within this many days is degraded. */
    certExpiryDays: integer("cert_expiry_days").notNull().default(14),
    status: text("status").$type<MonitorStatus>().notNull().default("pending"),
    /** A tick claims the monitor by pushing this into the future. */
    nextCheckAt: timestamp("next_check_at", { withTimezone: true, mode: "date" }).notNull(),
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
  (table) => [index("check_results_monitor_checked_at_idx").on(table.monitorId, table.checkedAt)],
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

/** The languages Vigía is translated into. */
export type InstanceLocale = "en" | "es";

/** What the admin configures for the whole installation. Always a single row. */
export const settings = pgTable(
  "settings",
  {
    id: integer("id").primaryKey().default(1),
    /** Null until the admin picks one; visitors then get their browser's language. */
    defaultLocale: text("default_locale").$type<InstanceLocale>(),
  },
  (table) => [check("settings_single_row", sql`${table.id} = 1`)],
);
