/**
 * The database address to migrate through. Migrations hold a lock for the
 * whole session, which a connection pooler does not keep, so the direct
 * address wins when there is one: Neon's integration on Vercel sets it as
 * `DATABASE_URL_UNPOOLED` next to the pooled `DATABASE_URL`.
 */
export function migrationDatabaseUrl(env: Record<string, string | undefined>): string | null {
  return env.DATABASE_URL_UNPOOLED?.trim() || env.DATABASE_URL?.trim() || null;
}
