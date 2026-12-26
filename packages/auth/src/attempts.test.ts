import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ATTEMPT_WINDOW_MS,
  clientFromForwardedFor,
  MAX_ATTEMPTS_PER_CLIENT,
  MAX_ATTEMPTS_TOTAL,
  releaseAttempt,
  reserveAttempt,
  UNKNOWN_CLIENT,
} from "./index";

describe("limited attempts", () => {
  let testDb: TestDatabase;
  const now = new Date("2026-12-26T12:00:00Z");
  const later = (ms: number) => new Date(now.getTime() + ms);

  const attempt = (client: string, kind: "signIn" | "setup" | "reset" = "signIn", at = now) =>
    reserveAttempt(testDb.db, kind, client, at);
  const fail = async (times: number, client: string) => {
    for (let i = 0; i < times; i++) await attempt(client);
  };
  const countRows = async () => (await testDb.db.select().from(schema.authAttempts)).length;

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
    await fail(MAX_ATTEMPTS_PER_CLIENT - 1, "10.0.0.1");
    expect(await attempt("10.0.0.1")).not.toBeNull();

    expect(await attempt("10.0.0.1")).toBeNull();
    expect(await countRows()).toBe(MAX_ATTEMPTS_PER_CLIENT);
  });

  it("does not count an attempt that turned out right", async () => {
    await fail(MAX_ATTEMPTS_PER_CLIENT - 1, "10.0.0.1");

    for (let i = 0; i < 3; i++) {
      const reservation = await attempt("10.0.0.1");
      expect(reservation).not.toBeNull();
      await releaseAttempt(testDb.db, reservation as number);
    }
  });

  it("cannot be outrun by trying many times at once", async () => {
    const results = await Promise.all(
      Array.from({ length: MAX_ATTEMPTS_PER_CLIENT * 3 }, () => attempt("10.0.0.1")),
    );

    expect(results.filter((id) => id !== null)).toHaveLength(MAX_ATTEMPTS_PER_CLIENT);
  });

  it("does not hold one client's failures against another", async () => {
    await fail(MAX_ATTEMPTS_PER_CLIENT, "10.0.0.1");

    expect(await attempt("10.0.0.2")).not.toBeNull();
  });

  it("counts each kind of attempt on its own", async () => {
    await fail(MAX_ATTEMPTS_PER_CLIENT, "10.0.0.1");

    expect(await attempt("10.0.0.1", "reset")).not.toBeNull();
  });

  it("lets the client try again once the window has passed", async () => {
    await fail(MAX_ATTEMPTS_PER_CLIENT, "10.0.0.1");

    expect(await attempt("10.0.0.1", "signIn", later(ATTEMPT_WINDOW_MS - 1))).toBeNull();
    expect(await attempt("10.0.0.1", "signIn", later(ATTEMPT_WINDOW_MS))).not.toBeNull();
  });

  it("stops everyone when failures pile up from many addresses", async () => {
    // Someone who changes address on every try never reaches the per-client limit.
    await testDb.db.insert(schema.authAttempts).values(
      Array.from({ length: MAX_ATTEMPTS_TOTAL }, (_, i) => ({
        kind: "signIn" as const,
        client: `10.0.${i}.1`,
        attemptedAt: now,
      })),
    );

    expect(await attempt("192.168.1.1")).toBeNull();
  });

  it("holds visitors with no known address only to the limit for everyone", async () => {
    // Otherwise ten wrong passwords from anyone would lock out everybody.
    await fail(MAX_ATTEMPTS_PER_CLIENT, UNKNOWN_CLIENT);

    expect(await attempt(UNKNOWN_CLIENT)).not.toBeNull();
  });

  it("forgets attempts older than the window", async () => {
    await fail(3, "10.0.0.1");

    await attempt("10.0.0.1", "signIn", later(ATTEMPT_WINDOW_MS));

    expect(await countRows()).toBe(1);
  });
});

describe("the address a request came from", () => {
  it("is unknown unless a proxy is trusted to report it", () => {
    expect(clientFromForwardedFor("203.0.113.7", 0)).toBe(UNKNOWN_CLIENT);
    expect(clientFromForwardedFor(null, 1)).toBe(UNKNOWN_CLIENT);
  });

  it("is what the trusted proxy added, not what the visitor claimed", () => {
    // The visitor sent "1.2.3.4"; the one proxy in front appended the real address.
    expect(clientFromForwardedFor("1.2.3.4, 203.0.113.7", 1)).toBe("203.0.113.7");
    expect(clientFromForwardedFor("1.2.3.4, 203.0.113.7, 10.0.0.5", 2)).toBe("203.0.113.7");
  });

  it("accepts IPv6 and ignores anything that is not an address", () => {
    expect(clientFromForwardedFor("2001:db8::1", 1)).toBe("2001:db8::1");
    expect(clientFromForwardedFor("not-an-address", 1)).toBe(UNKNOWN_CLIENT);
    expect(clientFromForwardedFor("203.0.113.7", 2)).toBe(UNKNOWN_CLIENT);
  });
});
