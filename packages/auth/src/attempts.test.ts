import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ATTEMPT_WINDOW_MS,
  MAX_ATTEMPTS_PER_CLIENT,
  MAX_ATTEMPTS_TOTAL,
  recordFailedAttempt,
  tooManyAttempts,
} from "./index";

describe("failed attempts", () => {
  let testDb: TestDatabase;
  const now = new Date("2026-12-26T12:00:00Z");
  const later = (ms: number) => new Date(now.getTime() + ms);

  const fail = async (times: number, client: string, kind: "signIn" | "setup" | "reset") => {
    for (let i = 0; i < times; i++) await recordFailedAttempt(testDb.db, kind, client, now);
  };

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  beforeEach(async () => {
    await testDb.db.delete(schema.authAttempts);
  });

  afterAll(async () => {
    await testDb.destroy();
  });

  it("lets a client try until it has failed too many times", async () => {
    await fail(MAX_ATTEMPTS_PER_CLIENT - 1, "10.0.0.1", "signIn");
    expect(await tooManyAttempts(testDb.db, "signIn", "10.0.0.1", now)).toBe(false);

    await fail(1, "10.0.0.1", "signIn");
    expect(await tooManyAttempts(testDb.db, "signIn", "10.0.0.1", now)).toBe(true);
  });

  it("does not hold one client's failures against another", async () => {
    await fail(MAX_ATTEMPTS_PER_CLIENT, "10.0.0.1", "signIn");

    expect(await tooManyAttempts(testDb.db, "signIn", "10.0.0.2", now)).toBe(false);
  });

  it("counts each kind of attempt on its own", async () => {
    await fail(MAX_ATTEMPTS_PER_CLIENT, "10.0.0.1", "signIn");

    expect(await tooManyAttempts(testDb.db, "reset", "10.0.0.1", now)).toBe(false);
  });

  it("lets the client try again once the window has passed", async () => {
    await fail(MAX_ATTEMPTS_PER_CLIENT, "10.0.0.1", "signIn");

    expect(
      await tooManyAttempts(testDb.db, "signIn", "10.0.0.1", later(ATTEMPT_WINDOW_MS - 1)),
    ).toBe(true);
    expect(await tooManyAttempts(testDb.db, "signIn", "10.0.0.1", later(ATTEMPT_WINDOW_MS))).toBe(
      false,
    );
  });

  it("stops everyone when failures pile up from many addresses", async () => {
    // Someone who changes address on every try never reaches the per-client limit.
    for (let i = 0; i < MAX_ATTEMPTS_TOTAL; i++) {
      await recordFailedAttempt(testDb.db, "signIn", `10.0.${i}.1`, now);
    }

    expect(await tooManyAttempts(testDb.db, "signIn", "192.168.1.1", now)).toBe(true);
  });

  it("forgets failures older than the window", async () => {
    await fail(3, "10.0.0.1", "signIn");

    await recordFailedAttempt(testDb.db, "signIn", "10.0.0.1", later(ATTEMPT_WINDOW_MS));

    expect(await testDb.db.select().from(schema.authAttempts)).toHaveLength(1);
  });
});
