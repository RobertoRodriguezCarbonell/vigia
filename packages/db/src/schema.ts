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

/** `pending` until the first check finishes. */
export type MonitorStatus = "pending" | "up" | "down";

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
    status: text("status").$type<"up" | "down">().notNull(),
    /** Null when there was no response to time. */
    latencyMs: integer("latency_ms"),
    message: text("message").notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [index("check_results_monitor_checked_at_idx").on(table.monitorId, table.checkedAt)],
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
