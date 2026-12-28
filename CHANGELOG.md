# Changelog

What changed in each version of Vigía, newest first. The notes of a release
are the section of its version here.

## Unreleased

- **Vercel + Neon:** a deploy button in the README creates the project and
  the database. Each deployment applies the database migrations before it
  builds, through the database's direct address, and stops if they fail.

## [0.1.0]

The first version: a self-hosted uptime monitor you can run with Docker.

### What it checks

- **Websites and APIs:** the status code, a text the answer must contain, how
  long it took, and when the TLS certificate expires. It can sign in with a
  username and password.
- **TCP ports**, **Postgres** and **Redis** databases, **DNS records**, and
  **heartbeats**: an address a scheduled job calls when it finishes.
- A failed check is retried before a monitor counts as down. A service that
  answers slowly, or whose certificate is about to expire, shows as degraded.

### What it tells you

- **Incidents** open when a monitor goes down and close when it recovers, with
  how long each lasted.
- **Notifications** by email, Discord, Slack, Telegram or a webhook, only when
  something changes. One that does not go out is retried.
- **Availability** over 24 hours, 7, 30 and 90 days, and a chart of response
  times.
- A **public status page** you can turn on: how each service you choose is
  doing, its last 90 days and its recent outages.

### Running it

- One Docker image with the web app and the worker, and a Docker Compose file
  that starts them with Postgres.
- A **setup wizard** for the first run: the language, the admin account, a
  first monitor and a notification channel.
- English and Spanish, light and dark.
- Passwords, connection strings and channel settings are encrypted at rest.

### Known limits

- A monitor can point at any address the server can reach, your own network
  included. Only link-local and cloud metadata addresses are refused.
- When the network of the machine running Vigía fails, every monitor goes
  down and you are told about each: there is no suppression of alerts.
- On Vercel's Hobby plan the schedule runs every 15 minutes at most.
- One admin account. No teams, no public API, no maintenance windows.
