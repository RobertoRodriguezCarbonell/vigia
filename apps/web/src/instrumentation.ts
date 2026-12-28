/** Applies pending database migrations when the server starts, where there is a server. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // On Vercel the build applies them (scripts/migrate.ts): a function has no
  // migration files on disk, and would try again on every cold start.
  if (process.env.VERCEL) return;
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return;

  try {
    const { migrate } = await import("@vigia/db");
    await migrate(databaseUrl);
  } catch (error) {
    // Keep serving: the home page explains that the database cannot be reached.
    console.error("Could not apply database migrations:", error);
  }
}
