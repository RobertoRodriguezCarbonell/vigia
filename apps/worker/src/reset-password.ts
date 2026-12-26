import { createInterface } from "node:readline/promises";
import { StringDecoder } from "node:string_decoder";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, resetAdminPassword } from "@vigia/auth";
import { connect } from "@vigia/db";

/**
 * Sets a new password for the admin account, for when the old one is lost.
 * Whoever can run a command inside the container already runs the installation.
 *
 *   docker compose exec web node worker/reset-password.cjs
 */
async function main(): Promise<number> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("DATABASE_URL is not set. There is no database to reset the password in.");
    return 1;
  }

  const password = await askForPassword();
  if (password === null) return 1;

  const { db, close } = connect(databaseUrl);
  try {
    const result = await resetAdminPassword(db, password);
    if (result.ok) {
      console.log(`Password changed for ${result.email}. Every open session was closed.`);
      return 0;
    }
    console.error(
      result.reason === "noAdmin"
        ? "There is no admin account yet. Open Vigía in a browser to create it."
        : `Use a password of ${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_LENGTH} characters.`,
    );
    return 1;
  } finally {
    await close();
  }
}

/** Asks twice on a terminal, without showing what is typed. A script can pipe the password in instead. */
async function askForPassword(): Promise<string | null> {
  if (!process.stdin.isTTY) {
    const lines = createInterface({ input: process.stdin });
    for await (const line of lines) return line;
    console.error("No password was given.");
    return null;
  }

  const password = await askHidden("New password: ");
  if ((await askHidden("Repeat it: ")) !== password) {
    console.error("The two passwords are not the same. Nothing was changed.");
    return null;
  }
  return password;
}

function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const { stdin, stdout } = process;
    // Keeps a character whole when its bytes arrive in two pieces.
    const decoder = new StringDecoder("utf8");
    let typed = "";
    const finish = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off("data", onData);
      stdout.write("\n");
    };
    const onData = (chunk: Buffer) => {
      for (const char of decoder.write(chunk)) {
        if (char === "\r" || char === "\n") {
          finish();
          resolve(typed);
          return;
        }
        if (char === "\u0003" || char === "\u0004") {
          // Ctrl+C or Ctrl+D
          finish();
          process.exit(130);
        }
        if (char === "\u007f" || char === "\b") typed = typed.slice(0, -1);
        // Arrow keys and the like are not part of a password.
        else if (char >= " ") typed += char;
      }
    };
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
