import { bigserial, index, pgTable, text, timestamp } from "drizzle-orm/pg-core";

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
