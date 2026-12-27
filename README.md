# Vigía

Open-source, self-hosted uptime monitor for websites, APIs, databases and
services. You run it on your own infrastructure: a VPS with Docker, or
Vercel + Neon.

> Early days: the foundations are in place, monitors are not yet. "Vigía" is a
> working name. Work is tracked in the [issues](../../issues).

## Run it with Docker

You need Docker. Then:

```sh
cp .env.example .env   # and fill in the values it explains
docker compose up
```

Open http://localhost:3000. That one command starts the web app, the worker
and Postgres, and applies the database migrations.

The first time, Vigía asks for the setup code (`VIGIA_SETUP_CODE` in your
`.env`) and creates the admin account: the only one that can sign in and manage
monitors. After that nobody else can register.

The web app only answers on the machine it runs on, because it speaks plain
HTTP. To reach it from other machines, put it behind an HTTPS proxy, or set
`WEB_BIND=0.0.0.0` in `.env` on a network you trust. The proxy must send
`X-Forwarded-Proto: https`, so the session cookie is marked HTTPS-only.

Wrong passwords and codes are limited: 100 every 15 minutes in total. Someone
hammering the sign-in form can therefore keep you out while they keep at it;
resetting the password (below) clears the count. Set `VIGIA_TRUSTED_PROXIES` to
the number of proxies in front (usually 1) so each visitor gets a limit of
their own, 10 every 15 minutes, and yours is not used up by others.

### Lost the admin password?

Vigía sends no email, so you reset it by proving you run the installation.
Either way, every open session is closed.

- **With a shell (Docker):** run
  `docker compose exec web node worker/reset-password.cjs` and type the new
  password.
- **Without one (Vercel and the like):** set `VIGIA_RESET_CODE` to a code of at
  least 12 characters, redeploy, open `/reset` and type the code and the new
  password. Remove the variable afterwards.

## Notifications

Under **Notifications**, add a channel and choose the monitors it hears about;
a monitor's own channels can also be changed from the dashboard. Vigía tells
the channel when one of them goes down, becomes degraded or recovers: once per
change, never once per failed check.

Every channel has a **Send test** button, and the page lists the latest
notifications with whether each one was delivered, is being retried or failed,
and why. A notification that does not go out is retried after 1 minute, then 5
minutes, 30 minutes and 2 hours, and given up on after the fifth attempt. A
test is tried once.

The settings of a channel are stored encrypted (AES-256-GCM) with a key
derived from `VIGIA_SECRET`, which the web app and the worker must share. If
you change `VIGIA_SECRET`, the existing channels can no longer be read: delete
them and add them again.

### Email

Vigía sends email through any SMTP server: give it the server, the port, how
the connection is protected (STARTTLS, TLS or none), a username and password
if the server asks for them, the sender and up to 20 recipients. Emails are
written in the default language of the installation, set under **Settings**.
"Delivered" means the mail server took the email.

### Webhook

The call is a `POST` with this JSON:

```json
{
  "id": "358c3552-6316-4e78-918c-9874edf17177",
  "event": "down",
  "monitor": {
    "id": "05f1b983-e546-4881-b0e4-c75d97f7ca98",
    "name": "Shop",
    "type": "http",
    "url": "https://example.com/"
  },
  "status": "down",
  "previousStatus": "up",
  "message": "HTTP 503",
  "occurredAt": "2026-12-25T10:00:30.000Z"
}
```

`event` is `down`, `degraded` or `recovered`, or `test` when you press **Send
test**: the monitor in a test is made up. Answer with any 2xx within 10
seconds; anything else, a redirect included, counts as a failure. A retry
carries the same `id`, so use it to ignore a notification you already handled.

## Develop

You need Node 22.9 or newer, pnpm and Docker.

```sh
pnpm install
cp .env.example .env            # fill it in; same password in DATABASE_URL
docker compose up -d postgres   # just the database
pnpm dev                        # web app on :3000 and the worker
```

| Command            | What it does                                              |
| ------------------ | --------------------------------------------------------- |
| `pnpm lint`        | Lint and format check (Biome)                             |
| `pnpm format`      | Fix lint and formatting                                   |
| `pnpm typecheck`   | Type-check every package                                  |
| `pnpm test`        | Run the tests; they need the Postgres from Docker Compose |
| `pnpm build`       | Build the web app and the worker                          |
| `pnpm db:generate` | Create a migration after changing the database schema     |

Tests run against a real Postgres. Each test file gets its own throwaway
database, so they never touch your development data. They use the
`DATABASE_URL` from your `.env`; point them elsewhere with `TEST_DATABASE_URL`.

## What is where

| Path              | What it is                                             |
| ----------------- | ------------------------------------------------------ |
| `apps/web`        | Next.js app: interface, API and public pages           |
| `apps/worker`     | Long-running process that runs the engine in a loop    |
| `packages/engine` | The check engine, shared by the web app and the worker |
| `packages/auth`   | The admin account: creating it, signing in, resetting  |
| `packages/db`     | Database schema, migrations and connection             |
| `packages/notify` | Notification channels and the queue of deliveries      |

The interface is available in English and Spanish. Every string of the
interface lives in `apps/web/messages`; none is hard-coded. What the worker
writes to people, such as emails, lives in `packages/notify/src/texts.ts`.

## License

MIT
