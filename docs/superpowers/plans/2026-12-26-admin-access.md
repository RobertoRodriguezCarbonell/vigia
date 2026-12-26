# Admin Access With Setup Code Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Protect the installation: a setup code creates the single admin account, registration then closes, and every management screen and action requires the signed-in admin.

**Architecture:** A new `@vigia/auth` package owns everything that touches accounts: the Better Auth instance, creating the admin, and resetting the password. It is tested against a real Postgres like `@vigia/engine`. The web app adds `/setup`, `/login` and `/reset`, and one `requireAdmin()` that every management page and server action calls. The Docker reset command is a second bundled entry of the worker app.

**Tech Stack:** Better Auth 1.7 (email and password, Drizzle adapter, `nextCookies` plugin), Drizzle, Next.js 16 server actions, next-intl, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-admin-access-design.md` (issue #6).

## Global Constraints

- Read the guide in `apps/web/node_modules/next/dist/docs/` before using a Next API (`apps/web/AGENTS.md`).
- No fixed text in screens: every string goes in `apps/web/messages/en.json` and `es.json`, same keys in both.
- Code, comments and commit messages in English. No `Co-Authored-By`, no "Generated with" line.
- Environment variables: `VIGIA_SECRET` (sessions, at least 32 characters), `VIGIA_SETUP_CODE` and `VIGIA_RESET_CODE` (at least 12 characters each; shorter counts as not set).
- Passwords: 12 to 128 characters.
- No public Better Auth HTTP handler is mounted: sign-in, sign-out and account creation happen only in server actions.
- Changing language and theme stays open to every visitor.
- `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` pass before the PR.

## Review Focus

- Two setup submissions at the same moment: exactly one account is created (Task 2 test).
- An account created by `createAdmin` must be able to sign in through Better Auth, and after a reset only the new password works (Task 2 tests).
- A new page or server action added without `requireAdmin()` (Task 4 guard test).
- `VIGIA_SECRET` or the database missing: `/login` and `/setup` explain what to set instead of crashing (Task 3, checked in the browser).
- Email typed with capitals or spaces at setup and at sign-in: both find the same account (Task 2 test).

---

### Task 1: Account tables

**Files:**
- Modify: `packages/db/src/schema.ts`
- Create: `packages/db/drizzle/0004_*.sql` (generated)

- [ ] Add the four Better Auth tables to the schema, exported as `user`, `session`, `account`, `verification`, with the columns Better Auth 1.7 expects for email and password (confirm against the installed package). Text ids, `user.email` unique, `session.token` unique, `session.userId` and `account.userId` cascade on delete, indexes on both `userId` columns.
- [ ] Run `pnpm db:generate`; check the SQL only creates those tables.
- [ ] Commit.

### Task 2: `@vigia/auth` package

**Files:**
- Create: `packages/auth/package.json`, `tsconfig.json`, `vitest.config.ts` (copy the engine's)
- Create: `packages/auth/src/index.ts`, `src/auth.ts`, `src/admin.ts`, `src/admin.test.ts`

**Interfaces (produced):**

```ts
export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;
export const MIN_CODE_LENGTH = 12;

/** The code from the environment, or null when it is unset or too short to be safe. */
export function readCode(value: string | undefined): string | null;
/** Constant-time comparison. */
export function codesMatch(given: string, expected: string): boolean;

export type Auth = ReturnType<typeof createAuth>;
export function createAuth(db: Database, options: { secret: string; secureCookies: boolean; plugins?: BetterAuthPlugin[] }): Auth;

export async function adminExists(db: Database): Promise<boolean>;

export type AccountField = "email" | "password";
export type CreateAdminResult =
  | { ok: true; email: string }
  | { ok: false; reason: "codeNotConfigured" | "wrongCode" | "adminExists" }
  | { ok: false; reason: "invalid"; invalid: AccountField[] };
export async function createAdmin(db: Database, input: {
  code: string; expectedCode: string | null; email: string; password: string; now?: Date;
}): Promise<CreateAdminResult>;

export type ResetPasswordResult =
  | { ok: true; email: string }
  | { ok: false; reason: "noAdmin" | "invalidPassword" };
/** Sets a new password for the oldest account and signs it out everywhere. */
export async function resetAdminPassword(db: Database, password: string, now?: Date): Promise<ResetPasswordResult>;
```

- `createAuth`: `emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength, maxPasswordLength }`, Drizzle adapter over the Task 1 tables.
- `createAdmin`: checks in this order: code configured, code matches, fields valid, no user yet. Runs in one transaction that first takes `pg_advisory_xact_lock`, counts users, then inserts the `user` row (name = email, email trimmed and lowercased) and its `credential` `account` row with the password hashed by `better-auth/crypto`.
- `resetAdminPassword`: one transaction: update the credential account's password, delete that user's sessions.

- [ ] Write `admin.test.ts` (real database via `createTestDatabase`, tables emptied before each test):
  - `readCode` returns null for undefined, `""` and an 11-character value, and the value for 12 characters.
  - `createAdmin` refuses with `codeNotConfigured` when `expectedCode` is null, and creates nothing.
  - refuses with `wrongCode`; creates nothing.
  - refuses with `invalid` listing `email` for `"not-an-email"` and `password` for 11 and 129 characters.
  - creates the account; `adminExists` goes from false to true.
  - a second call with a correct code returns `adminExists`; still one user.
  - two calls at once (`Promise.all`): exactly one `ok`, one user row.
  - created with `"  Admin@Example.com "`: `auth.api.signInEmail` with `admin@example.com` and the password succeeds; a wrong password is rejected.
  - `auth.api.signUpEmail` is rejected (registration closed) and creates no user.
  - `resetAdminPassword`: `noAdmin` on an empty database; `invalidPassword` for 11 characters; after a reset the old password fails, the new one signs in, and sessions opened before are gone.
- [ ] Run `pnpm --filter @vigia/auth test`: fails (nothing implemented).
- [ ] Implement until it passes. Add the package to the Dockerfile's manifest copy list.
- [ ] Commit.

### Task 3: Setup, sign-in and sign-out

**Files:**
- Create: `apps/web/src/lib/auth.ts`
- Create: `apps/web/src/app/setup/{page.tsx,actions.ts,setup-form.tsx}`
- Create: `apps/web/src/app/login/{page.tsx,actions.ts,login-form.tsx}`
- Create: `apps/web/src/auth/actions.ts` (`signOut`)
- Modify: `apps/web/src/components/site-header.tsx`, `apps/web/messages/{en,es}.json`, `apps/web/package.json`, `apps/web/next.config.ts` (`transpilePackages`), `turbo.json` (`globalEnv`)

**Interfaces (produced by `lib/auth.ts`):**

```ts
export type Access =
  | { state: "unavailable"; problem: "database" | "secret" }
  | { state: "noAdmin" }
  | { state: "signedOut" }
  | { state: "signedIn"; email: string };
/** Who is asking. Worked out at most once per request (React `cache`). */
export const getAccess: () => Promise<Access>;
/** The signed-in admin's email, or a redirect: to /setup when there is no account, else to /login. */
export async function requireAdmin(): Promise<string>;
/** The Better Auth instance for this request, or null when the database or VIGIA_SECRET is missing. */
export async function getAuth(): Promise<Auth | null>;
```

- `secureCookies` is true when the request's `x-forwarded-proto` is `https`.
- `/setup`: redirects to `/` when signed in and to `/login` when an account exists. Shows a notice instead of the form when the database, `VIGIA_SECRET` or `VIGIA_SETUP_CODE` is missing. On success the action signs the admin in and redirects to `/`.
- `/login`: redirects to `/setup` when there is no account and to `/` when signed in. A failed sign-in shows one message that does not say which field was wrong, and keeps the email typed.
- Header: Settings link and a sign-out button only when signed in.

- [ ] Build the three screens and actions with their messages in both languages.
- [ ] `pnpm --filter @vigia/web test` (the message parity test covers the new keys) and `pnpm typecheck` pass.
- [ ] Commit.

### Task 4: Protect management screens and actions

**Files:**
- Modify: `apps/web/src/app/page.tsx`, `monitors/new/page.tsx`, `monitors/new/actions.ts`, `settings/page.tsx`, `settings/actions.ts`
- Create: `apps/web/src/app/guard.test.ts`

- [ ] Write `guard.test.ts`: it walks `src/app`; every `page.tsx`, `route.ts` and every file starting with `"use server"` must contain a `requireAdmin(` call, except the public ones listed by path: `setup/page.tsx`, `setup/actions.ts`, `login/page.tsx`, `login/actions.ts`, `reset/page.tsx`, `reset/actions.ts`. Run it: fails for the five files above.
- [ ] Call `await requireAdmin()` first in each page and action. Run the test: passes.
- [ ] Commit.

### Task 5: Password reset

**Files:**
- Create: `apps/web/src/app/reset/{page.tsx,actions.ts,reset-form.tsx}`
- Create: `apps/worker/src/reset-password.ts`
- Modify: `apps/worker/tsup.config.ts` (second entry), `apps/worker/package.json`, `apps/web/messages/{en,es}.json`, login page (link to `/reset` only while `VIGIA_RESET_CODE` is set)

- `/reset`: `notFound()` unless `readCode(process.env.VIGIA_RESET_CODE)` is set. Form: reset code and new password. On success redirects to `/login` with a notice that says the password changed and reminds to remove the variable.
- `reset-password.ts`: asks for the new password twice without echoing it (reads one line from stdin when it is not a terminal), calls `resetAdminPassword`, prints the account's email. Exit code 1 on any refusal. Runs as `docker compose exec web node worker/reset-password.cjs`.

- [ ] Build both; `pnpm build` produces `apps/worker/dist/reset-password.cjs`.
- [ ] Run the built command against the local database and sign in with the new password.
- [ ] Commit.

### Task 6: Deployment and documentation

**Files:**
- Modify: `docker-compose.yml`, `.env.example`, `README.md`

- [ ] Pass `VIGIA_SECRET`, `VIGIA_SETUP_CODE` and `VIGIA_RESET_CODE` to the web service. Document the three in `.env.example` with how to generate them (`openssl rand -hex 32`). Replace the "no sign-in yet" comments. README: first run, and both ways of resetting a lost password.
- [ ] Full check: `pnpm lint && pnpm typecheck && pnpm test && pnpm build`, then the whole flow in the browser (setup, sign out, sign in, wrong password, reset, signed-out redirect).
- [ ] Commit.
