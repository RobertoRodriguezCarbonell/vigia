import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const MIN_SECRET_LENGTH = 32;
const VERSION = "v1";
const IV_BYTES = 12;
/** Ties the key to this one use, so it is never the key that signs sessions. */
const KEY_PURPOSE = "vigia:stored-credentials:v1";

/**
 * The key credentials are sealed with, derived from VIGIA_SECRET. Throws when
 * the secret is missing or too short: saving credentials unprotected is worse
 * than not saving them.
 */
function key(): Buffer {
  const secret = process.env.VIGIA_SECRET?.trim() ?? "";
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `VIGIA_SECRET must be set to at least ${MIN_SECRET_LENGTH} characters to store credentials.`,
    );
  }
  return Buffer.from(hkdfSync("sha256", secret, "", KEY_PURPOSE, 32));
}

/** Encrypts a value for storage, with AES-256-GCM. */
export function seal(value: unknown): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return [
    VERSION,
    ...[iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url")),
  ].join(".");
}

/**
 * Reads back a sealed value. Null when it cannot be read: VIGIA_SECRET is
 * missing or is not the one it was sealed with, or the value was altered.
 */
export function open(sealed: string): unknown {
  const [version, iv, tag, data] = sealed.split(".");
  if (version !== VERSION || !iv || !tag || data === undefined) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    const text = Buffer.concat([
      decipher.update(Buffer.from(data, "base64url")),
      decipher.final(),
    ]).toString("utf8");
    return JSON.parse(text);
  } catch {
    return null;
  }
}
