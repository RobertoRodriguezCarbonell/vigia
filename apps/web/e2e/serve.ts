import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { type Database, schema } from "@vigia/db";
import { createTestDatabase } from "@vigia/db/testing";
import {
  type CheckOutcome,
  createMonitor,
  runTick,
  saveStatusPage,
  setStatusPageLogo,
} from "@vigia/engine";
import { E2E_PORT } from "../playwright.config";
import { sample } from "./sample";
import { seedShowcase } from "./showcase";

// Starts the app for the browser tests, on a database made here with sample
// data: a status page with three services (one working, one down, one with
// problems), a monitor left off it, and a few days of history. It has no
// account and no language yet: the setup wizard's test gives it both.

const rootEnvFile = path.join(import.meta.dirname, "../../../.env");
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

const DAY_MS = 24 * 60 * 60 * 1000;
const SECRET = "a-secret-for-browser-tests-of-at-least-32-characters";
const SAMPLE_INTERVAL_SECONDS = 6 * 60 * 60;

const up: CheckOutcome = { status: "up", latencyMs: 40, message: "HTTP 200" };
const down: CheckOutcome = {
  status: "down",
  latencyMs: null,
  message: "Could not connect (ECONNREFUSED 10.0.0.7:443)",
};
const slow: CheckOutcome = { status: "up", latencyMs: 900, message: "HTTP 200" };

/** The smallest PNG there is: one transparent pixel. */
const LOGO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

async function seed(db: Database): Promise<void> {
  const now = new Date();
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const daysAgo = (days: number, minutes: number) =>
    new Date(today.getTime() - days * DAY_MS + minutes * 60_000);

  const add = async (name: string, slowThresholdMs?: number) => {
    const host = name.toLowerCase().replaceAll(" ", "-");
    const created = await createMonitor(
      db,
      {
        url: `https://${host}.corp.example/health`,
        name,
        intervalSeconds: 60,
        retries: 0,
        slowThresholdMs,
      },
      { now: daysAgo(5, 0) },
    );
    if (!created.ok) throw new Error(`Could not add ${name}`);
    return created.id;
  };
  const shop = await add(sample.services.up);
  const api = await add(sample.services.down);
  const blog = await add(sample.services.degraded, 500);
  await add(sample.hidden);
  const unnamed = await createMonitor(
    db,
    { type: "tcp", host: "queue.corp.example", port: 5672 },
    { now: daysAgo(5, 0) },
  );
  if (!unnamed.ok) throw new Error("Could not add the unnamed monitor");

  /** One tick in which the named services get that answer and the rest are fine. */
  const tick = (at: Date, answers: Record<string, CheckOutcome> = {}) =>
    runTick(db, {
      source: "worker",
      now: at,
      wait: async () => {},
      runCheck: async (request) => {
        // The monitor without a name checks a port, and has no address of this kind.
        const url = request.type === "http" ? request.url : "";
        const name = Object.keys(answers).find((key) => url.includes(`//${key.toLowerCase()}.`));
        return name ? (answers[name] as CheckOutcome) : up;
      },
    });

  // Four days ago, all fine. Three days ago, the shop was down for twelve
  // minutes. Two days ago nothing ran: a day without data. Yesterday, all fine.
  await tick(daysAgo(4, 600));
  await tick(daysAgo(3, 600), { [sample.services.up]: down });
  await tick(daysAgo(3, 612));
  await tick(daysAgo(1, 600));
  // Now: the API is down and the blog answers slowly.
  await tick(new Date(now.getTime() - 120_000), { [sample.services.degraded]: slow });
  await tick(new Date(now.getTime() - 60_000), {
    [sample.services.down]: down,
    [sample.services.degraded]: slow,
  });

  // The sample is as it should be. Its monitors are not due again for hours,
  // so a tick run by a test leaves them as they are.
  await db.update(schema.monitors).set({
    intervalSeconds: SAMPLE_INTERVAL_SECONDS,
    nextCheckAt: new Date(now.getTime() + SAMPLE_INTERVAL_SECONDS * 1000),
  });

  await setStatusPageLogo(db, LOGO);
  await saveStatusPage(db, {
    enabled: true,
    name: sample.pageName,
    monitorIds: [shop, api, blog],
  });
}

// A throwaway database, as the other tests make: on the Postgres of
// TEST_DATABASE_URL, or else of DATABASE_URL. Always the same one, made anew:
// this script is stopped without warning, so it cannot count on dropping it.
// With --showcase it is the installation of the README's pictures instead.
const forPictures = process.argv.includes("--showcase");
const database = await createTestDatabase({ name: forPictures ? "vigia_showcase" : "vigia_e2e" });
// What seals stored credentials while the sample is made is what opens them in the app.
process.env.VIGIA_SECRET = SECRET;
await (forPictures ? seedShowcase(database.db) : seed(database.db));

const app = spawn(
  process.execPath,
  [
    path.join(import.meta.dirname, "../node_modules/next/dist/bin/next"),
    "dev",
    "--port",
    String(E2E_PORT),
  ],
  {
    cwd: path.join(import.meta.dirname, ".."),
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: database.url,
      VIGIA_SECRET: SECRET,
      VIGIA_SETUP_CODE: sample.setupCode,
      VIGIA_TICK_SECRET: sample.tickSecret,
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
);
const stop = () => app.kill();
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
app.on("exit", async (code) => {
  // The app is gone, so nothing holds the database open any more.
  await database.destroy().catch(() => undefined);
  process.exit(code ?? 0);
});
