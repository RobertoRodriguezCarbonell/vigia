import { connect, type Database } from "@vigia/db";

// Reuse one pool across hot reloads in development.
const globalForDb = globalThis as unknown as { vigiaDb?: Database };

/** The shared database connection, or null when DATABASE_URL is not configured. */
export function getDb(): Database | null {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return null;
  globalForDb.vigiaDb ??= connect(databaseUrl).db;
  return globalForDb.vigiaDb;
}
