import type { schema } from "@vigia/db";

export type Notification = schema.Notification;

/** A notification on its way out. The id is the same on every retry, so a receiver can tell repeats apart. */
export type OutgoingNotification = Notification & { id: string };

export type ReadConfigResult<Config> =
  | {
      ok: true;
      config: Config /** What to call the channel when the user gives no name. */;
      defaultName: string;
    }
  | { ok: false /** The settings that cannot be used, by name. */; invalid: string[] };

export type SendOptions = {
  /** How long to wait for the other side before giving up. */
  timeoutMs: number;
  /** The language of the installation, for channels that send words to people. */
  locale: schema.InstanceLocale;
};

/**
 * What every kind of channel provides. Adding a channel means writing one of
 * these and listing it in `adapters`; the queue, the retries and the engine
 * stay as they are.
 */
export type ChannelAdapter<Config> = {
  /** Checks the settings the user typed and turns them into what is stored. */
  readConfig: (input: Record<string, string | undefined>) => ReadConfigResult<Config>;
  /** Where the channel sends, in a line that is safe to show: never a password. */
  describe: (config: Config) => string;
  /** Sends one notification. Resolves once the other side accepted it; throws, saying why, when it did not. */
  send: (config: Config, notification: OutgoingNotification, options: SendOptions) => Promise<void>;
};
