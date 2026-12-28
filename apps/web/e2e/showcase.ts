import { createAdmin } from "@vigia/auth";
import { type Database, schema } from "@vigia/db";
import {
  type CheckOutcome,
  createMonitor,
  recordHeartbeat,
  runTick,
  saveStatusPage,
  setDefaultLocale,
} from "@vigia/engine";

// An installation that has been running for three months, for the pictures in
// the README: a few monitors with a believable history. Nothing here is
// checked by the tests.

export const showcase = {
  admin: { email: "owner@example.com", password: "a-password-for-the-pictures" },
  /** The monitor whose page is in the README. */
  detailed: "API",
};

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** How often the engine ran, and so how often every monitor asks to be checked. */
const EVERY_MINUTES = 5;

/** A number that looks random and is the same every time: pictures should not change by themselves. */
const wobble = (seed: number) => Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1;

export async function seedShowcase(db: Database): Promise<void> {
  const now = new Date();
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = new Date(today.getTime() - 89 * DAY_MS);

  await setDefaultLocale(db, "en");
  await createAdmin(db, {
    code: "the-pictures",
    expectedCode: "the-pictures",
    ...showcase.admin,
  });

  const add = async (input: Parameters<typeof createMonitor>[1]) => {
    const created = await createMonitor(
      db,
      { ...input, intervalSeconds: EVERY_MINUTES * 60, retries: 0 },
      { now: start },
    );
    if (!created.ok) throw new Error(`Could not add a monitor: ${created.invalid.join(", ")}`);
    return created.id;
  };
  const website = await add({ url: "https://www.example.com", name: "Website" });
  const api = await add({
    url: "https://api.example.com/health",
    name: showcase.detailed,
    slowThresholdMs: 600,
  });
  const database = await add({
    type: "postgres",
    name: "Database",
    connectionString: "postgres://vigia:not-a-real-password@db.example.com:5432/app",
  });
  const backup = await createMonitor(
    db,
    {
      type: "heartbeat",
      name: "Nightly backup",
      intervalSeconds: 24 * 60 * 60,
      graceSeconds: 3600,
    },
    { now: start },
  );
  if (!backup.ok) throw new Error("Could not add the heartbeat monitor");

  // Three months of days already added up. The API had a bad day and a short
  // outage; the website was not being watched for two days.
  const perDay = (24 * 60) / EVERY_MINUTES;
  const days = Array.from({ length: 89 }, (_, index) => index);
  await db.insert(schema.dailyAggregates).values(
    [website, api, database].flatMap((monitorId, which) =>
      days.flatMap((index) => {
        if (monitorId === website && (index === 40 || index === 41)) return [];
        const failures =
          monitorId === api && index === 62 ? 96 : monitorId === api && index === 75 ? 4 : 0;
        const base = [120, 240, 9][which] as number;
        return [
          {
            monitorId,
            day: new Date(start.getTime() + index * DAY_MS).toISOString().slice(0, 10),
            checks: perDay,
            failures,
            latencyAvgMs: Math.round(base * (0.9 + wobble(index + which * 100) * 0.3)),
            latencyP95Ms: Math.round(base * 1.8),
          },
        ];
      }),
    ),
  );
  await db.insert(schema.incidents).values([
    {
      monitorId: api,
      reason: "HTTP 503",
      startedAt: new Date(start.getTime() + 62 * DAY_MS + 9 * 60 * MINUTE_MS),
      resolvedAt: new Date(start.getTime() + 62 * DAY_MS + 17 * 60 * MINUTE_MS),
      durationSeconds: 8 * 60 * 60,
    },
    {
      monitorId: api,
      reason: "No response within 10 s",
      startedAt: new Date(start.getTime() + 75 * DAY_MS + 14 * 60 * MINUTE_MS),
      resolvedAt: new Date(start.getTime() + 75 * DAY_MS + 14 * 60 * MINUTE_MS + 20 * MINUTE_MS),
      durationSeconds: 20 * 60,
    },
  ]);

  // The last day, check by check: the engine ran every five minutes. Around
  // three hours ago the API was down for a quarter of an hour, and it has
  // been answering slowly for the last half hour.
  const ticks = (24 * 60) / EVERY_MINUTES;
  for (let index = ticks; index >= 1; index--) {
    const minutesAgo = index * EVERY_MINUTES;
    const at = new Date(now.getTime() - minutesAgo * MINUTE_MS);
    await runTick(db, {
      source: "worker",
      now: at,
      wait: async () => {},
      runCheck: async (request): Promise<CheckOutcome> => {
        if (request.type === "postgres") {
          const latencyMs = Math.round(7 + wobble(index) * 6);
          return { status: "up", latencyMs, message: "Connected and answered a query" };
        }
        const isApi = request.type === "http" && request.url.includes("api.");
        if (isApi && minutesAgo <= 195 && minutesAgo > 180) {
          return { status: "down", latencyMs: null, message: "HTTP 503" };
        }
        const base = isApi ? (minutesAgo <= 30 ? 780 : 230) : 110;
        const latencyMs = Math.round(base * (0.85 + wobble(index + (isApi ? 500 : 0)) * 0.4));
        return { status: "up", latencyMs, message: "HTTP 200" };
      },
    });
  }
  // The backup ran last night.
  const monitors = await db.select().from(schema.monitors);
  const heartbeatToken = monitors.find((monitor) => monitor.id === backup.id)?.heartbeatToken;
  if (heartbeatToken) {
    await recordHeartbeat(db, heartbeatToken, {
      now: new Date(now.getTime() - 7 * 60 * MINUTE_MS),
    });
  }

  await saveStatusPage(db, {
    enabled: true,
    name: "Acme",
    monitorIds: [website, api, database],
  });
}
