# Vigía

Open-source, self-hosted uptime monitor for websites, APIs, databases and
services. You run it on your own infrastructure: a VPS with Docker, or
Vercel + Neon.

> Early days: the foundations are in place, monitors are not yet. "Vigía" is a
> working name. Work is tracked in the [issues](../../issues).

## Run it with Docker

You need Docker. Then:

```sh
cp .env.example .env   # and change POSTGRES_PASSWORD
docker compose up
```

Open http://localhost:3000. That one command starts the web app, the worker
and Postgres, and applies the database migrations.

The web app only answers on the machine it runs on. Vigía has no sign-in yet, so
anyone who can open it can manage monitors; to reach it from other machines
anyway, set `WEB_BIND=0.0.0.0` in `.env`.

## Develop

You need Node 22.9 or newer, pnpm and Docker.

```sh
pnpm install
cp .env.example .env            # set the same password in DATABASE_URL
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
| `packages/db`     | Database schema, migrations and connection             |
| `packages/notify` | Notification channels                                  |

The interface is available in English and Spanish. Every user-facing string
lives in `apps/web/messages`; none is hard-coded.

## License

MIT
