type Env = Record<string, string | undefined>;

/**
 * The database address to migrate through. Migrations hold a lock for the
 * whole session, which a connection pooler does not keep, so the direct
 * address wins when there is one: Neon's integration on Vercel sets it as
 * `DATABASE_URL_UNPOOLED` next to the pooled `DATABASE_URL`.
 */
export function migrationDatabaseUrl(env: Env): string | null {
  return env.DATABASE_URL_UNPOOLED?.trim() || env.DATABASE_URL?.trim() || null;
}

/**
 * Whether this build may change the database. On Vercel only a production
 * deployment does: a preview is built from a branch nobody has accepted yet,
 * and it often shares the production database. A project whose previews have
 * a database of their own (Neon branching) opts in with
 * `VIGIA_MIGRATE_PREVIEWS=1`. Outside Vercel the script was run on purpose.
 */
export function buildMayMigrate(env: Env): boolean {
  const target = env.VERCEL_ENV?.trim();
  if (!target || target === "production") return true;
  return target === "preview" && env.VIGIA_MIGRATE_PREVIEWS?.trim() === "1";
}
