import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { type Database, schema } from "@vigia/db";
import { hashPassword } from "better-auth/crypto";
import { and, asc, eq, sql } from "drizzle-orm";

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;
/** Nothing slows down guessing, so a setup or reset code has to be long enough not to be guessed. */
export const MIN_CODE_LENGTH = 12;

const MAX_EMAIL_LENGTH = 254;
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** The provider name Better Auth gives to email-and-password accounts. */
const CREDENTIAL_PROVIDER = "credential";
// Arbitrary constant: everyone creating the first account takes this lock.
const SETUP_LOCK_ID = 847_201_134;

/** The code from the environment, or null when it is unset or too short to be safe. */
export function readCode(value: string | undefined): string | null {
  const code = value?.trim() ?? "";
  return code.length >= MIN_CODE_LENGTH ? code : null;
}

/** Compares two codes without revealing, through timing, how much of a guess was right. */
export function codesMatch(given: string, expected: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(given.trim()), digest(expected));
}

function isValidPassword(password: string): boolean {
  return password.length >= MIN_PASSWORD_LENGTH && password.length <= MAX_PASSWORD_LENGTH;
}

export async function adminExists(db: Database): Promise<boolean> {
  const [first] = await db.select({ id: schema.user.id }).from(schema.user).limit(1);
  return first !== undefined;
}

export type AccountField = "email" | "password";

export type CreateAdminInput = {
  /** The setup code the visitor typed. */
  code: string;
  /** The setup code of the installation, from `readCode`. */
  expectedCode: string | null;
  email: string;
  password: string;
  /** Injected so tests control time. */
  now?: Date;
};

export type CreateAdminResult =
  | { ok: true; email: string }
  | { ok: false; reason: "codeNotConfigured" | "wrongCode" | "adminExists" }
  | { ok: false; reason: "invalid"; invalid: AccountField[] };

/**
 * Creates the admin account of a fresh installation. It works once: after an
 * account exists it refuses, whoever asks and whatever code they bring.
 */
export async function createAdmin(
  db: Database,
  input: CreateAdminInput,
): Promise<CreateAdminResult> {
  if (input.expectedCode === null) return { ok: false, reason: "codeNotConfigured" };
  // Asked before the code is compared: once set up, nobody learns whether a guess was right.
  if (await adminExists(db)) return { ok: false, reason: "adminExists" };
  if (!codesMatch(input.code, input.expectedCode)) return { ok: false, reason: "wrongCode" };

  const email = input.email.trim().toLowerCase();
  const invalid: AccountField[] = [];
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL_SHAPE.test(email)) invalid.push("email");
  if (!isValidPassword(input.password)) invalid.push("password");
  if (invalid.length > 0) return { ok: false, reason: "invalid", invalid };

  const passwordHash = await hashPassword(input.password);
  const now = input.now ?? new Date();

  return db.transaction(async (tx) => {
    // Two people finishing setup at once: the second waits here, then finds the account.
    await tx.execute(sql`select pg_advisory_xact_lock(${SETUP_LOCK_ID})`);
    const [existing] = await tx.select({ id: schema.user.id }).from(schema.user).limit(1);
    if (existing) return { ok: false, reason: "adminExists" };

    const userId = randomUUID();
    await tx
      .insert(schema.user)
      .values({ id: userId, name: email, email, createdAt: now, updatedAt: now });
    await tx.insert(schema.account).values({
      id: randomUUID(),
      userId,
      accountId: userId,
      providerId: CREDENTIAL_PROVIDER,
      password: passwordHash,
      createdAt: now,
      updatedAt: now,
    });
    return { ok: true, email };
  });
}

export type ResetPasswordResult =
  { ok: true; email: string } | { ok: false; reason: "noAdmin" | "invalidPassword" };

/**
 * Gives the admin (the oldest account) a new password and signs them out
 * everywhere. Whoever calls this has already proved they run the installation.
 */
export async function resetAdminPassword(
  db: Database,
  password: string,
  now: Date = new Date(),
): Promise<ResetPasswordResult> {
  if (!isValidPassword(password)) return { ok: false, reason: "invalidPassword" };
  const passwordHash = await hashPassword(password);

  return db.transaction(async (tx) => {
    const [admin] = await tx
      .select({ id: schema.user.id, email: schema.user.email })
      .from(schema.user)
      .orderBy(asc(schema.user.createdAt))
      .limit(1);
    if (!admin) return { ok: false, reason: "noAdmin" };

    await tx
      .update(schema.account)
      .set({ password: passwordHash, updatedAt: now })
      .where(
        and(
          eq(schema.account.userId, admin.id),
          eq(schema.account.providerId, CREDENTIAL_PROVIDER),
        ),
      );
    await tx.delete(schema.session).where(eq(schema.session.userId, admin.id));
    // Wrong passwords tried so far, by the admin or by anyone else, stop counting.
    await tx.delete(schema.authAttempts).where(eq(schema.authAttempts.kind, "signIn"));
    return { ok: true, email: admin.email };
  });
}
