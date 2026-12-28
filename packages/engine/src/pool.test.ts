import { connect } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

describe("the connection pool", () => {
  let testDb: TestDatabase;

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  afterAll(async () => {
    await testDb.destroy();
  });

  it("keeps working after the server closes a connection that was waiting in it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const handle = connect(testDb.url);
    try {
      const mine = await handle.db.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      const pid = mine.rows[0]?.pid;

      // What Neon does when it suspends, or any Postgres when it restarts.
      const server = new pg.Client({ connectionString: testDb.url });
      await server.connect();
      await server.query("select pg_terminate_backend($1)", [pid]);
      await server.end();

      await vi.waitFor(() => expect(warn).toHaveBeenCalled());
      const again = await handle.db.execute<{ one: number }>(sql`select 1 as one`);
      expect(again.rows[0]?.one).toBe(1);
    } finally {
      await handle.close();
      warn.mockRestore();
    }
  });
});
