# Vigía

Open-source, self-hosted uptime monitor for websites, APIs, databases and
scheduled jobs. It checks them again and again, tells you when one stops
answering, and can show your customers a status page. You run it on your own
infrastructure: a server with Docker, or Vercel + Neon.

![The dashboard: each monitor with how it is doing now and its availability](docs/screenshots/dashboard.png)

| A monitor                                                                                     | The public status page                                                                                        |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| ![A monitor's page: availability, response times and incidents](docs/screenshots/monitor.png) | ![The status page: each service, its last 90 days and the recent incidents](docs/screenshots/status-page.png) |

- **Checks** websites and APIs, TCP ports, Postgres and Redis, DNS records,
  and heartbeats from scheduled jobs.
- **Tells you** by email, Discord, Slack, Telegram or a webhook, only when
  something changes.
- **Keeps the history**: incidents with how long they lasted, availability
  over 90 days, response times.
- **Shows a status page** to whoever you want, with nothing on it you did not
  choose to publish.
- In English and Spanish. One admin account, a setup wizard, no telemetry.

"Vigía" is a working name. What changed in each version is in the
[changelog](CHANGELOG.md).

## Install

### With Docker

You need a machine with Docker. Get the two files that describe the
installation, and fill in the second:

```sh
curl -O https://raw.githubusercontent.com/RobertoRodriguezCarbonell/vigia/main/docker-compose.yml
curl -o .env https://raw.githubusercontent.com/RobertoRodriguezCarbonell/vigia/main/.env.example
```

`.env` explains each value. Three of them you have to set: `POSTGRES_PASSWORD`,
`VIGIA_SECRET` and `VIGIA_SETUP_CODE`. Then:

```sh
docker compose pull   # the published image
docker compose up -d
```

Open http://localhost:3000. That starts the web app, the worker that runs the
checks and Postgres, and applies the database migrations. To update, set
`VIGIA_VERSION` in `.env` to the version you want, or leave it out for the
latest, and run the same two commands again.

From a clone of this repository, `docker compose up` alone builds the image
from the source instead of fetching it.

### On Vercel + Neon

> This path has not been through a real deployment yet, and what it uses of
> the free plans has not been measured. A tested guide and a recommended
> cadence are still to come.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FRobertoRodriguezCarbonell%2Fvigia&root-directory=apps%2Fweb&project-name=vigia&repository-name=vigia&env=VIGIA_SECRET%2CVIGIA_SETUP_CODE&envDescription=VIGIA_SECRET%3A%20at%20least%2032%20random%20characters.%20VIGIA_SETUP_CODE%3A%20at%20least%2012%2C%20asked%20once%20to%20create%20the%20admin%20account.&envLink=https%3A%2F%2Fgithub.com%2FRobertoRodriguezCarbonell%2Fvigia%23on-vercel--neon&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22neon%22%2C%22productSlug%22%3A%22neon%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this repository to your GitHub account, creates the Vercel
project from `apps/web`, creates a Postgres database on
[Neon](https://neon.tech) and connects it, and asks for two values:

- `VIGIA_SECRET`: at least 32 random characters, for example from
  `openssl rand -hex 32`.
- `VIGIA_SETUP_CODE`: at least 12 characters. It is asked once, to create the
  admin account.

To do it by hand instead: import the repository in Vercel with `apps/web` as
the root directory, connect a Neon database from the project's **Storage**
tab, set those two variables and deploy.

Each deployment applies the pending database migrations before it builds, and
does not go live if they fail. They go through the direct address of the
database (`DATABASE_URL_UNPOOLED`, which Neon's integration sets next to
`DATABASE_URL`), because a migration holds a lock that a connection pooler
does not keep. With a database you connect yourself, `DATABASE_URL` alone is
enough.

Only a production deployment changes the database. A preview deployment is
built from a branch that has not been accepted yet, so it applies nothing,
even when it shares the production database. If your previews have a database
of their own (Neon can create a branch for each), set
`VIGIA_MIGRATE_PREVIEWS=1` for the Preview environment and they migrate it.

There is no worker on Vercel: a schedule declared in `apps/web/vercel.json`
runs the checks, every 15 minutes on the Hobby plan. To check more often
without paying for Pro, let a free outside scheduler call the tick endpoint:

1. Add `VIGIA_TICK_SECRET` to the project's environment variables (at least
   12 characters, for example from `openssl rand -hex 32`) and redeploy.
2. In a cron service such as [cron-job.org](https://cron-job.org), create a
   job that requests `https://your-vigia.example/api/tick` every minute, with
   the header `Authorization: Bearer <your secret>` and the longest timeout
   the service allows.

Both can run at once: no check runs twice. Keep in mind that every tick wakes
the database, and a database that never sleeps uses more of Neon's free
compute. See [How often monitors are checked](#how-often-monitors-are-checked).

### The first time

The first time, a short wizard takes you from an empty installation to a
working monitor:

1. Choose the language of the installation.
2. Create the admin account, with the setup code (`VIGIA_SETUP_CODE` in your
   `.env`). It is the only account that can sign in and manage monitors;
   after that nobody else can register.
3. Add a first monitor: the address of your website is enough.
4. Add a notification channel, or skip it and add one later.

The wizard is only there until the account exists.

### Reaching it from other machines

With Docker, the web app only answers on the machine it runs on, because it speaks plain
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

## How often monitors are checked

Something has to run the engine: each run (a "tick") checks the monitors that
are due. A monitor is only checked when the engine runs, so none is checked
more often than that, whatever interval it asks for. Vigía measures how often
the engine really runs. Each monitor on the dashboard shows the interval it is
really checked at, with a warning when that is worse than configured, and
**Settings** shows the last run and the real cadence.

There are three ways to run the engine. They can be combined freely: no check
ever runs twice, and nothing has to be configured for them to coexist.

- **The worker (Docker).** `docker compose up` starts it. It runs a tick every
  few seconds, so every monitor gets the interval it asks for.
- **The schedule (Vercel).** `apps/web/vercel.json` declares a
  [Vercel Schedule](https://vercel.com/docs/schedules) that runs a tick every
  15 minutes, the most the Hobby plan allows. On Pro it can run every minute:
  change `*/15 * * * *` to `* * * * *` in that file. The function it calls has
  no public address and needs no secret.
- **The tick endpoint (anything else).** Set `VIGIA_TICK_SECRET` and have any
  scheduler call `/api/tick` as often as you need, for example a free outside
  cron service to check every minute on Vercel Hobby:

  ```sh
  curl -H "Authorization: Bearer $VIGIA_TICK_SECRET" https://your-vigia.example/api/tick
  ```

  It answers with how many checks it ran, for example
  `{"checked":3,"postponed":0}`. The request lasts as long as the checks do,
  which is a while when a site is down and is being retried, so give the caller
  a generous timeout.

A tick started by the schedule or the endpoint has about four minutes for its
checks. What does not fit waits for the next tick; running out of time never
marks a monitor as down.

## What a monitor can check

| Type           | It is up when                                                                                |
| -------------- | -------------------------------------------------------------------------------------------- |
| Website or API | The address answers with an accepted status code, and the expected text if you ask for one   |
| TCP port       | The port accepts a connection                                                                |
| Postgres       | The database lets Vigía in and answers `select 1`                                            |
| Redis          | Redis answers `PING`, after signing in if there is a password                                |
| DNS record     | The name has a record of that type (A, AAAA, CNAME, MX, TXT or NS) with the value you expect |
| Heartbeat      | A job or a backup of yours has called its address in time                                    |

A Postgres or Redis monitor takes a connection string, such as
`postgres://user:password@host:5432/database` or `redis://:password@host:6379`
(`rediss://` for TLS). It holds a password, so it is stored encrypted
(AES-256-GCM) with a key derived from `VIGIA_SECRET`, and it is never shown
again: the dashboard shows it without the password, and editing the monitor
starts with the field blank. If you change `VIGIA_SECRET`, those monitors go
down saying their connection string cannot be read: edit them and type it
again. Give Vigía a user that can only connect; it needs no access to your
data.

### A website behind a username and password

A website monitor can sign in with basic authentication: give it the username
and the password in its settings. The password is stored encrypted, like a
database's connection string, and is not shown again; editing the monitor
starts with that field blank, and blank keeps it. If you change the username,
or the address to another site, Vigía asks for the password again: the saved
one is only for the site and the user it was saved for.

A login typed in the address itself (`https://user:password@site`) is taken
out of it and kept the same way, so the address on the dashboard and in the
notifications never has one. The login is sent only to the site the monitor
points at: if that site redirects the check somewhere else, the password does
not go along.

### Where a website check may go

You can point a monitor at your own network on purpose. A monitor's checks
may go to this machine or to a private address when:

- its address says so by itself: `localhost`, or an address such as
  `10.0.0.5` or `192.168.1.20`; or
- you tick **This address is inside my private network** in its settings,
  which is what an internal host name needs.

Such a monitor follows redirects among private addresses, and out to the
internet and back.

What a check does not do is end up somewhere you did not choose:

- **A monitor of the internet never reaches a private address.** A site you
  monitor cannot send the check to `http://10.0.0.5/admin` or to `localhost`
  with a redirect, nor by changing what its name resolves to. The check is
  stored as down, and its message says why.
- **Link-local and cloud metadata addresses are never reached**, by any
  monitor, as its address or as a redirect: `169.254.0.0/16` (where
  `169.254.169.254` hands out a cloud machine's credentials), `fe80::/10`, and
  the metadata addresses providers keep elsewhere.
- **Redirects are followed five times at most**, and only to `http` or `https`
  addresses.
- All of this is judged on the IP address the connection is made to, not on
  the name: a host name that resolves to one of those addresses is refused
  like the address itself. An IPv4 address written as an IPv6 one is judged
  as the IPv4 address it is.

This covers website monitors. A TCP, Postgres, Redis or DNS monitor connects
only to the address you gave it, and follows nothing.

A heartbeat monitor works the other way round: it checks nothing, and waits
to be called. It is for things that run on a schedule, such as a backup or a
nightly job. Its page shows an address of its own, which the job calls when it
finishes well:

```sh
0 3 * * * /usr/local/bin/backup.sh && curl -fsS -m 10 --retry 3 https://your-vigia/api/heartbeat/<token>
```

You say how often the call is expected and how late it may be. When that time
passes without one, the monitor goes down and you are told; the next call
brings it back up. The address needs no sign-in, so whoever has it can say the
job ran: treat it as a password. For the job to reach it, the web app must be
reachable from where the job runs (see `WEB_BIND` above).

## Status page

Under **Status page** you can publish a page for your customers at `/status`:
how each service is doing now, a bar for each of the last 90 days (grey for
the days without data) and the recent outages with how long they lasted.
Anyone can open it without signing in.

- It is off until you turn it on. While it is off, `/status` answers "not
  found".
- You choose which monitors it shows, and can give each a public name. Without
  one, a monitor appears under its own name.
- It never shows where a monitor points or what its checks said, only whether
  the service works. A monitor you gave no name is named after where it
  points, so it is not shown until it has a public name; nor is one whose
  name reads as an address, such as `db.internal:5432`.
- You can give the page a name and a logo: a PNG, JPEG, GIF or WebP image of
  up to 256 KB. The logo is kept in the database, so it works the same on
  Docker and on Vercel.
- The page is read-only: everything on it comes from the checks. It is shown
  in the installation's language, and each visitor can switch.

For others to reach it, the web app must be reachable by them (see `WEB_BIND`
above). Only `/status`, the logo and the heartbeat addresses answer without
signing in; everything else asks for the admin account.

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

### Discord, Slack and Telegram

Vigía can write to the chat you already use. The message is laid out the way
each one does it: the change as a headline, what the check said, the monitor's
address and when it happened, with a colour (Discord, Slack) or a sign
(Telegram) for down, degraded and recovered.

- **Discord:** in the channel's settings, under **Integrations**, create a
  webhook and paste its address.
- **Slack:** create an app for your workspace at <https://api.slack.com/apps>,
  turn on **Incoming Webhooks**, add one for the channel and paste its address.
- **Telegram:** create a bot with [@BotFather](https://t.me/BotFather) and
  paste its token. Add the bot to the group or channel (or write to it once
  yourself), and give the chat's number: those of groups and channels start
  with `-`. A public channel can also be given as `@name`.

A webhook's address and a bot's token work as passwords: whoever has one can
write to that chat. They are stored encrypted like every channel's settings,
and are not shown again.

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

## Known limits

Things this version does not do, so they do not come as a surprise:

- **Monitors can point at your own network.** There is no restriction on where
  a monitor may point, beyond the link-local and cloud metadata addresses no
  check reaches. Whoever has the admin account can make Vigía connect to
  anything its server can reach. See
  [Where a website check may go](#where-a-website-check-may-go).
- **No suppression of alerts when Vigía's own network fails.** If the machine
  running the checks loses its connection, every monitor goes down and each
  one is announced. Vigía cannot tell that the fault is on its side.
- **On Vercel's Hobby plan, checks run every 15 minutes at most**, whatever
  interval a monitor asks for. The dashboard says so on each monitor it
  affects, and Settings shows how to check more often.
- **Checks come from one place**: the server Vigía runs on. A site that is
  down for everyone else but reachable from there shows as up.
- **One admin account.** No teams, roles or public API.
- **The status page is automatic.** Incidents cannot be written or edited by
  hand, and there are no maintenance windows.
- **A DNS monitor sees what the resolver's cache has**, so a changed record
  shows when its TTL runs out.

## Contributing

Bugs, ideas and changes are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).

## Develop

You need Node 22.9 or newer, pnpm and Docker.

```sh
pnpm install
cp .env.example .env            # fill it in; same password in DATABASE_URL
docker compose up -d postgres   # just the database
pnpm dev                        # web app on :3000 and the worker
```

| Command            | What it does                                            |
| ------------------ | ------------------------------------------------------- |
| `pnpm lint`        | Lint and format check (Biome)                           |
| `pnpm format`      | Fix lint and formatting                                 |
| `pnpm typecheck`   | Type-check every package                                |
| `pnpm test`        | Run the tests; they need Postgres and Redis (see below) |
| `pnpm test:e2e`    | Run the browser tests (see below)                       |
| `pnpm build`       | Build the web app and the worker                        |
| `pnpm db:generate` | Create a migration after changing the database schema   |

Tests run against a real Postgres. Each test file gets its own throwaway
database, so they never touch your development data. They use the
`DATABASE_URL` from your `.env`; point them elsewhere with `TEST_DATABASE_URL`.

The Redis monitor is tested against a real Redis too. Docker Compose has one
that only starts when asked for:

```sh
docker compose --profile test up -d redis
```

The tests look for it on `redis://localhost:6379`; point them elsewhere with
`TEST_REDIS_URL`. They store nothing in it.

`pnpm test:e2e` drives the real app in a real browser with
[Playwright](https://playwright.dev). It makes a database of its own
(`vigia_e2e`, made anew on each run) with sample data and starts the app on
it, so it needs only that same Postgres. The first time, install the browser:

```sh
pnpm --filter @vigia/web exec playwright install chromium
```

Or use a Chrome you already have: `E2E_BROWSER_CHANNEL=chrome pnpm test:e2e`.

The pictures at the top of this file are taken from an installation made for
them (`apps/web/e2e/showcase.ts`). When a screen they show changes, take them
again with `pnpm --filter @vigia/web screenshots`.

### Releasing a version

1. Set the version in the root `package.json` and add its section to
   `CHANGELOG.md`.
2. Once that is on `main`, tag it: `git tag v0.1.0 && git push origin v0.1.0`.

The tag starts a workflow that publishes the Docker image to the GitHub
container registry as `0.1.0`, `0.1` and `latest`, and creates the release
with that version's notes from the changelog.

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
