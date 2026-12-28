/**
 * Applies the pending database migrations and stops the build when it cannot.
 * Vercel runs it before `next build` (see vercel.json): there the server has
 * no migration files on disk to apply when it starts, and a version that
 * needs a newer database must not go live without it. Only a production
 * deployment migrates; a preview leaves the database as it is.
 */
import { migrate } from "@vigia/db";
import { buildMayMigrate, migrationDatabaseUrl } from "../src/lib/migration-url";

if (!buildMayMigrate(process.env)) {
  console.log(
    "Not a production deployment: the database migrations are not applied. " +
      "Set VIGIA_MIGRATE_PREVIEWS=1 if previews have a database of their own.",
  );
  process.exit(0);
}

const databaseUrl = migrationDatabaseUrl(process.env);
if (!databaseUrl) {
  console.error(
    "DATABASE_URL is not set, so the database migrations cannot be applied. " +
      "Connect a Postgres database to the project (for example Neon) and deploy again.",
  );
  process.exit(1);
}

try {
  await migrate(databaseUrl);
  console.log("Database migrations applied.");
} catch (error) {
  // Only the message: a connection error object can carry the address, with its password.
  console.error(
    "Could not apply the database migrations:",
    error instanceof Error ? error.message : "unknown error",
  );
  process.exit(1);
}
