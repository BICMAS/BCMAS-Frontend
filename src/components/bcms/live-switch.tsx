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
  const enabled = liveAuthEnabled();
  const hydrated = useSyncExternalStore(subscribe, () => useSessionStore.persist.hasHydrated(), () => false);
  const devPersona = useSessionStore((s) => s.devPersona);
  if (!enabled) return sample;
  if (!hydrated) return <LoadingSkeleton variant="table" rows={5} />;
  return devPersona ? sample : live;
}
