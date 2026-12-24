"use client";

import { useSyncExternalStore, type ReactNode } from "react";

import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { liveAuthEnabled } from "@/features/authentication/services/live-auth";
import { useSessionStore } from "@/stores/session-store";

const subscribe = (onChange: () => void) => useSessionStore.persist.onFinishHydration(onChange);

/**
 * BCMS's own data when the person signed in through BCMS; the sample screens otherwise, including for
 * a sample persona picked with Dev role.
 */
export function LiveSwitch({ live, sample }: { live: ReactNode; sample: ReactNode }) {
  const mode = useLiveMode();
  if (mode === "loading") return <LoadingSkeleton variant="table" rows={5} />;
  return mode === "live" ? live : sample;
}

/** Whether the person signed in through BCMS ("live"), uses sample data, or the session is still loading. */
export function useLiveMode(): "live" | "sample" | "loading" {
  const enabled = liveAuthEnabled();
  const hydrated = useSyncExternalStore(subscribe, () => useSessionStore.persist.hasHydrated(), () => false);
  const devPersona = useSessionStore((s) => s.devPersona);
  if (!enabled) return "sample";
  if (!hydrated) return "loading";
  return devPersona ? "sample" : "live";
}
