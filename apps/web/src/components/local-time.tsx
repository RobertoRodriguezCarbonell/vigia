"use client";

import { useLocale } from "next-intl";
import { useSyncExternalStore } from "react";

const noop = () => () => {};

/** True once the page runs in the browser, where the visitor's time zone is known. */
export function useInBrowser(): boolean {
  return useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
}

/**
 * A moment in the visitor's own time zone. The server cannot know that zone,
 * so until the page runs in the browser it is shown in UTC, and says so.
 */
export function LocalTime({ at }: { at: string }) {
  const locale = useLocale();
  const inBrowser = useInBrowser();
  const text = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: inBrowser ? undefined : "UTC",
  }).format(new Date(at));
  return <time dateTime={at}>{inBrowser ? text : `${text} UTC`}</time>;
}
