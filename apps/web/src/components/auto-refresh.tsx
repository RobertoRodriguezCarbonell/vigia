"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Keeps a server-rendered page fresh by asking for it again every few seconds. */
export function AutoRefresh({ everyMs }: { everyMs: number }) {
  const router = useRouter();

  useEffect(() => {
    const refresh = () => {
      // Nobody is looking at a hidden tab; catch up when it comes back instead.
      if (document.visibilityState === "visible") router.refresh();
    };
    const timer = setInterval(refresh, everyMs);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router, everyMs]);

  return null;
}
