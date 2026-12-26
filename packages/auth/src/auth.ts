import type { Database } from "@vigia/db";
import { schema } from "@vigia/db";
import { type BetterAuthPlugin, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./admin";

export type AuthOptions = {
  /** Signs the session cookies. Changing it signs everyone out. */
  secret: string;
  /** True when visitors reach the app over HTTPS. */
  secureCookies: boolean;
  /** Extra plugins; the web app adds the one that writes cookies from server actions. */
  plugins?: BetterAuthPlugin[];
};

/**
 * The sign-in machinery: email and password, sessions in the database.
 * Registration is closed here for good; the only way in is `createAdmin`.
 */
export function createAuth(db: Database, options: AuthOptions) {
  return betterAuth({
    secret: options.secret,
    // Better Auth asks for a public address to build links and callbacks with. Vigía
    // uses neither, and running without one logs a warning on every start.
    baseURL: "http://localhost",
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
      },
    }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
    },
    advanced: { useSecureCookies: options.secureCookies },
    telemetry: { enabled: false },
    plugins: options.plugins ?? [],
  });
}

export type Auth = ReturnType<typeof createAuth>;
