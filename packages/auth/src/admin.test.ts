import { schema } from "@vigia/db";
import { createTestDatabase, type TestDatabase } from "@vigia/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type Auth,
  adminExists,
  codesMatch,
  createAdmin,
  createAuth,
  readCode,
  resetAdminPassword,
} from "./index";

const CODE = "correct-setup-code";
const PASSWORD = "a-long-password";

describe("admin account", () => {
  let testDb: TestDatabase;
  let auth: Auth;

  const create = (overrides: Partial<Parameters<typeof createAdmin>[1]> = {}) =>
    createAdmin(testDb.db, {
      code: CODE,
      expectedCode: CODE,
      email: "admin@example.com",
      password: PASSWORD,
      ...overrides,
    });

  const signIn = (email: string, password: string) =>
    auth.api.signInEmail({ body: { email, password } });

  const countUsers = async () => (await testDb.db.select().from(schema.user)).length;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    auth = createAuth(testDb.db, {
      secret: "a-test-secret-that-is-long-enough-to-use",
      secureCookies: false,
    });
  });

  beforeEach(async () => {
    // Sessions and accounts go with their user.
    await testDb.db.delete(schema.user);
  });

  afterAll(async () => {
    await testDb.destroy();
  });

  describe("codes from the environment", () => {
    it("counts a missing or short code as not set", () => {
      expect(readCode(undefined)).toBeNull();
      expect(readCode("")).toBeNull();
      expect(readCode("12345678901")).toBeNull();
    });

    it("accepts a code of twelve characters", () => {
      expect(readCode("123456789012")).toBe("123456789012");
    });

    it("compares codes exactly", () => {
      expect(codesMatch(CODE, CODE)).toBe(true);
      expect(codesMatch("correct-setup-cod", CODE)).toBe(false);
      expect(codesMatch("", CODE)).toBe(false);
    });
  });

  describe("creating the admin", () => {
    it("refuses when no setup code is configured", async () => {
      expect(await create({ expectedCode: null })).toEqual({
        ok: false,
        reason: "codeNotConfigured",
      });
      expect(await countUsers()).toBe(0);
    });

    it("refuses a wrong setup code", async () => {
      expect(await create({ code: "not-the-setup-code" })).toEqual({
        ok: false,
        reason: "wrongCode",
      });
      expect(await countUsers()).toBe(0);
    });

    it("says which fields need fixing", async () => {
      expect(await create({ email: "not-an-email", password: "x".repeat(11) })).toEqual({
        ok: false,
        reason: "invalid",
        invalid: ["email", "password"],
      });
      expect(await create({ password: "x".repeat(129) })).toEqual({
        ok: false,
        reason: "invalid",
        invalid: ["password"],
      });
      expect(await countUsers()).toBe(0);
    });

    it("creates the account", async () => {
      expect(await adminExists(testDb.db)).toBe(false);

      expect(await create()).toEqual({ ok: true, email: "admin@example.com" });

      expect(await adminExists(testDb.db)).toBe(true);
    });

    it("closes once the account exists, even with the right code", async () => {
      await create();

      expect(await create({ email: "second@example.com" })).toEqual({
        ok: false,
        reason: "adminExists",
      });
      expect(await countUsers()).toBe(1);
    });

    it("does not say whether a code is right once the account exists", async () => {
      await create();

      expect(await create({ code: "not-the-setup-code" })).toEqual({
        ok: false,
        reason: "adminExists",
      });
    });

    it("creates a single account when two people finish setup at once", async () => {
      const results = await Promise.all([
        create({ email: "first@example.com" }),
        create({ email: "second@example.com" }),
      ]);

      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(await countUsers()).toBe(1);
    });

    it("lets the admin sign in, however the email was typed", async () => {
      await create({ email: "  Admin@Example.com " });

      const signedIn = await signIn("admin@example.com", PASSWORD);

      expect(signedIn.user.email).toBe("admin@example.com");
      await expect(signIn("admin@example.com", "the-wrong-password")).rejects.toThrow();
    });

    it("keeps registration closed", async () => {
      await expect(
        auth.api.signUpEmail({
          body: { name: "Intruder", email: "intruder@example.com", password: PASSWORD },
        }),
      ).rejects.toThrow();
      expect(await countUsers()).toBe(0);
    });
  });

  describe("resetting the password", () => {
    it("lets the admin sign in again after being locked out by wrong attempts", async () => {
      await create();
      await testDb.db.insert(schema.authAttempts).values([
        { kind: "signIn", client: "10.0.0.1", attemptedAt: new Date() },
        { kind: "reset", client: "10.0.0.1", attemptedAt: new Date() },
      ]);

      await resetAdminPassword(testDb.db, "a-brand-new-password");

      const left = await testDb.db.select().from(schema.authAttempts);
      expect(left.map((attempt) => attempt.kind)).toEqual(["reset"]);
    });

    it("has nothing to reset before the account exists", async () => {
      expect(await resetAdminPassword(testDb.db, "a-brand-new-password")).toEqual({
        ok: false,
        reason: "noAdmin",
      });
    });

    it("refuses a password that is too short", async () => {
      await create();

      expect(await resetAdminPassword(testDb.db, "x".repeat(11))).toEqual({
        ok: false,
        reason: "invalidPassword",
      });
      await expect(signIn("admin@example.com", PASSWORD)).resolves.toBeDefined();
    });

    it("replaces the password and signs the admin out everywhere", async () => {
      await create();
      await signIn("admin@example.com", PASSWORD);
      expect(await testDb.db.select().from(schema.session)).toHaveLength(1);

      expect(await resetAdminPassword(testDb.db, "a-brand-new-password")).toEqual({
        ok: true,
        email: "admin@example.com",
      });

      expect(await testDb.db.select().from(schema.session)).toHaveLength(0);
      await expect(signIn("admin@example.com", PASSWORD)).rejects.toThrow();
      await expect(signIn("admin@example.com", "a-brand-new-password")).resolves.toBeDefined();
    });
  });
});
