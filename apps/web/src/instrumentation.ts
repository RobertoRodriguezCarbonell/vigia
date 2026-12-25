/** Applies pending database migrations when the server starts. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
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
