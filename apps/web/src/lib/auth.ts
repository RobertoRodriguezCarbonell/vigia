import { type Auth, adminExists, clientFromForwardedFor, createAuth } from "@vigia/auth";
import { nextCookies } from "better-auth/next-js";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getDb } from "./db";

const MIN_SECRET_LENGTH = 32;

/** The secret that signs session cookies, or null when it is unset or too short to be safe. */
export function readSecret(): string | null {
  const secret = process.env.VIGIA_SECRET?.trim() ?? "";
  return secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

// One instance per kind of cookie, reused across requests and hot reloads.
const globalForAuth = globalThis as unknown as { vigiaAuth?: Map<string, Auth> };

/** The sign-in machinery for this request, or null when the database or VIGIA_SECRET is missing. */
export async function getAuth(): Promise<Auth | null> {
  const db = getDb();
  const secret = readSecret();
  if (!db || !secret) return null;

  // Behind an HTTPS proxy the cookie must be HTTPS-only; on plain HTTP it would never come back.
  const forwardedProto = (await headers()).get("x-forwarded-proto") ?? "";
  const secureCookies = forwardedProto.split(",")[0]?.trim() === "https";

  globalForAuth.vigiaAuth ??= new Map();
  const instances = globalForAuth.vigiaAuth;
  const key = `${secureCookies}:${secret}`;
  let auth = instances.get(key);
  if (!auth) {
    // nextCookies lets sign-in and sign-out set the cookie from a server action.
    auth = createAuth(db, { secret, secureCookies, plugins: [nextCookies()] });
    instances.set(key, auth);
  }
  return auth;
}

/**
 * The address this request came from, to count wrong passwords per visitor.
 * It is only known when VIGIA_TRUSTED_PROXIES says how many proxies in front
 * of Vigía can be believed; without that every visitor counts as the same one.
 */
export async function clientAddress(): Promise<string> {
  const trustedProxies = Number.parseInt(process.env.VIGIA_TRUSTED_PROXIES ?? "", 10);
  return clientFromForwardedFor((await headers()).get("x-forwarded-for"), trustedProxies);
}

export type Access =
  /** Nobody can sign in until the installation is fixed. */
  | { state: "unavailable"; problem: "database" | "secret" }
  /** A fresh installation: the admin account has not been created. */
  | { state: "noAdmin" }
  | { state: "signedOut" }
  | { state: "signedIn"; email: string };

/** Who is asking. Worked out at most once per request. */
export const getAccess = cache(async (): Promise<Access> => {
  const db = getDb();
  if (!db) return { state: "unavailable", problem: "database" };
  const auth = await getAuth();
  if (!auth) return { state: "unavailable", problem: "secret" };

  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (session) return { state: "signedIn", email: session.user.email };
    return (await adminExists(db)) ? { state: "signedOut" } : { state: "noAdmin" };
  } catch (error) {
    console.error("Could not check who is signed in:", error);
    return { state: "unavailable", problem: "database" };
  }
});

/**
 * Lets only the signed-in admin through and returns their email. Everyone
 * else is sent to create the account, or to sign in. Every management page
 * and server action starts with this.
 */
export async function requireAdmin(): Promise<string> {
  const access = await getAccess();
  if (access.state === "signedIn") return access.email;
  redirect(access.state === "noAdmin" ? "/setup" : "/login");
}
