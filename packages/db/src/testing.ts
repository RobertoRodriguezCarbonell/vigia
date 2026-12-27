import { randomBytes } from "node:crypto";
import pg from "pg";
import { connect, type Database, migrate } from "./index";

const DEFAULT_URL = "postgres://vigia:vigia@localhost:5432/vigia";

export type TestDatabase = {
  db: Database;
  /** Where the throwaway database is, for whatever connects to it on its own. */
  url: string;
  /** Drops the throwaway database. Call it when the test file finishes. */
  destroy: () => Promise<void>;
};

/**
 * Creates a fresh, fully migrated database on a real Postgres, for one test
 * file. The server comes from `TEST_DATABASE_URL`, else `DATABASE_URL`, else
 * the Compose Postgres with its default password. Given a name, the database
 * has that name instead of a random one, for whoever may be stopped before it
 * can drop it: the next run starts by dropping it.
 */
export async function createTestDatabase(options: { name?: string } = {}): Promise<TestDatabase> {
  const adminUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? DEFAULT_URL;
  const name = options.name ?? `vigia_test_${randomBytes(6).toString("hex")}`;
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error(`Not a name for a test database: ${name}`);

  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  // A database with a name of its own is the same one every time: whatever a
  // run that could not clean up left behind goes first.
  if (options.name) await admin.query(`drop database if exists ${name} with (force)`);
  await admin.query(`create database ${name}`);
  await admin.end();

  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const drop = async () => {
    const cleaner = new pg.Client({ connectionString: adminUrl });
    await cleaner.connect();
    await cleaner.query(`drop database if exists ${name} with (force)`);
    await cleaner.end();
  };

  try {
    await migrate(url.toString());
  } catch (error) {
    await drop();
    throw error;
  }
  const handle = connect(url.toString());

  return {
    db: handle.db,
    url: url.toString(),
    destroy: async () => {
      await handle.close();
      await drop();
    },
  };
}
