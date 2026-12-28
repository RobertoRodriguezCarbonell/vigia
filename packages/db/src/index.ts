import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate as drizzleMigrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import * as schema from "./schema";

export * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

export type DatabaseHandle = {
  db: Database;
  close: () => Promise<void>;
};

/** Opens a connection pool. Works the same against Neon and a plain Postgres. */
export function connect(databaseUrl: string): DatabaseHandle {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  // The server may close a connection that is waiting in the pool: Neon does
  // when it suspends, and so does a restart. The pool drops that connection
  // and opens another when needed, but the error it emits stops the process
  // unless someone listens to it.
  pool.on("error", (error) => {
    console.warn("A database connection in the pool was closed:", error.message);
  });
  return { db: drizzle(pool, { schema }), close: () => pool.end() };
}

// Arbitrary constant: every Vigía process migrating the same database takes this lock.
const MIGRATION_LOCK_ID = 847_201_133;

/**
 * Applies pending migrations. Safe to call from several processes at once
 * (web and worker both do it on startup): an advisory lock serialises them.
 */
export async function migrate(
  databaseUrl: string,
  migrationsFolder: string = resolveMigrationsFolder(),
): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("select pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
    try {
      await drizzleMigrate(drizzle(client), { migrationsFolder });
    } finally {
      // Release explicitly: behind a connection pooler, closing the client
      // does not close the server session that holds the lock.
      await client.query("select pg_advisory_unlock($1)", [MIGRATION_LOCK_ID]);
    }
  } finally {
    await client.end();
  }
}

/**
 * Finds the SQL migrations on disk. `VIGIA_MIGRATIONS_DIR` wins (the Docker
 * image sets it); otherwise look next to this package, wherever we run from.
 */
export function resolveMigrationsFolder(): string {
  const fromEnv = process.env.VIGIA_MIGRATIONS_DIR;
  if (fromEnv) return fromEnv;

  const candidates = [
    path.resolve(process.cwd(), "packages/db/drizzle"),
    path.resolve(process.cwd(), "../../packages/db/drizzle"),
  ];
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    candidates.unshift(path.resolve(here, "../drizzle"));
  } catch {
    // Bundlers may not give a file URL here; the cwd-based candidates cover it.
  }
  const found = candidates.find((dir) => existsSync(path.join(dir, "meta", "_journal.json")));
  if (!found) {
    throw new Error(
      "Could not find the database migrations. Set VIGIA_MIGRATIONS_DIR to their folder.",
    );
  }
  return found;
}
