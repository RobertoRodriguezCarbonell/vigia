import { connect, migrate } from "@vigia/db";
import { runTick } from "@vigia/engine";

const TICK_EVERY_MS = 5_000;

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("DATABASE_URL is not set. The worker cannot start without a database.");
    process.exit(1);
  }

  await migrate(databaseUrl);
  const { db, close } = connect(databaseUrl);
  console.log(`Vigía worker started. Running a tick every ${TICK_EVERY_MS / 1000} s.`);

  let stopping = false;
  let wake: (() => void) | undefined;
  const stop = () => {
    stopping = true;
    wake?.();
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);

  while (!stopping) {
    try {
      await runTick(db, { source: "worker" });
    } catch (error) {
      // A failed tick must not kill the worker: the next one may succeed.
      console.error("Tick failed:", error);
    }
    await new Promise<void>((resolve) => {
      wake = resolve;
      setTimeout(resolve, TICK_EVERY_MS).unref();
    });
  }

  await close();
  console.log("Vigía worker stopped.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
