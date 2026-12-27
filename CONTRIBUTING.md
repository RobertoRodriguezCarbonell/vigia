# Contributing to Vigía

Thank you for wanting to help. This is what you need to know to get a change
in.

## Before you start

- **A bug or an idea?** Open an [issue](../../issues/new/choose). For anything
  bigger than a small fix, say what you have in mind before writing it, so
  nobody builds something that will not be merged.
- **A security problem?** Do not open a public issue. Report it privately
  through the repository's **Security** tab ("Report a vulnerability").

## Getting it running

You need Node 22.9 or newer, pnpm and Docker.

```sh
pnpm install
cp .env.example .env                         # fill it in; same password in DATABASE_URL
docker compose up -d postgres                # the database
docker compose --profile test up -d redis    # only for the tests
pnpm dev                                     # web app on :3000 and the worker
```

The README's [Develop](README.md#develop) section says what each command does
and what the tests need.

## What a change needs

- **Tests.** The engine and the notification package are tested against a real
  Postgres, with time and the network handed in so nothing sleeps or goes out
  to the internet. A screen that people use has a browser test in
  `apps/web/e2e`.
- **Every check passes**: `pnpm lint`, `pnpm typecheck`, `pnpm test`,
  `pnpm build` and `pnpm test:e2e`. CI runs the same.
- **Both languages.** No text of the interface is hard-coded: it goes in
  `apps/web/messages/en.json` and `es.json`, and a test fails when one has a
  text the other lacks.
- **A migration**, made with `pnpm db:generate`, when the database schema
  changes. Never edit one that is already on `main`.

## How the code is written

- Code, comments, commit messages and pull requests are in English.
- Comments say why, in plain words, for someone who was not there. They do not
  repeat what the code says.
- What Vigía says to its users is plain language too: "Down", not "Health
  check failure". If a message needs a technical term, it needs rewriting.
- Nothing that could say more than its owner meant is shown to the public or
  sent to a channel: no addresses, no passwords, no raw errors on the status
  page.

## Pull requests

- One change per pull request, small enough to read in one sitting.
- Say what changed and what a reviewer should look at twice: what you were
  unsure of, what you left out, what you could not test.
- Link the issue it closes.

## Where things are

The README's [What is where](README.md#what-is-where) lists the packages. The
design of the first phase is in `docs/superpowers/specs`.
