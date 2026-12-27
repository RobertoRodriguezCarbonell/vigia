import type { OutgoingNotification } from "./adapter";

/** A monitor going down, as the adapters receive it. For tests only. */
export const downNotification: OutgoingNotification = {
  id: "0b0e4c0e-6a57-4f0b-9d5c-0d8f4f2f8a11",
  event: "down",
  monitor: {
    id: "7c1f3f5e-2f6b-4d53-8a51-3a1d1c9f0e22",
    name: "Shop",
    type: "http",
    url: "https://example.com/",
  },
  status: "down",
  previousStatus: "up",
  message: "HTTP 503",
  occurredAt: "2026-12-25T10:00:00.000Z",
};

export const degradedNotification: OutgoingNotification = {
  ...downNotification,
  event: "degraded",
  status: "degraded",
  message: "HTTP 200, but slower than 500 ms",
};

export const recoveredNotification: OutgoingNotification = {
  ...downNotification,
  event: "recovered",
  status: "up",
  previousStatus: "down",
  message: "HTTP 200",
};

export const testNotification: OutgoingNotification = {
  ...downNotification,
  event: "test",
  status: "up",
  previousStatus: "up",
  monitor: { ...downNotification.monitor, name: "Test monitor" },
  message: "This is a test notification from Vigía. If you can read it, the channel works.",
};

/** A monitor whose name and message try to be markup. */
export const trickyNotification: OutgoingNotification = {
  ...downNotification,
  monitor: { ...downNotification.monitor, name: "<!channel> *Shop* & @everyone" },
  message: "<b>HTTP 503</b> _really_",
};
