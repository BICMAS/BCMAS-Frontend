"use client";

import { useEffect, useSyncExternalStore } from "react";

import { liveAuthEnabled } from "@/features/authentication/services/live-auth";
import { useSessionStore } from "@/stores/session-store";

import { useNotificationsStore } from "./store";

/** How often an open page checks BCMS for new notifications. */
export const NOTIFICATION_REFRESH_MS = 60_000;

const subscribe = (onChange: () => void) => useSessionStore.persist.onFinishHydration(onChange);

/**
 * Keeps the notifications store on the signed-in person's BCMS notifications: loads them, then
 * checks again every minute and whenever the tab comes back into view. Sample personas, and
 * Platform admins (who belong to no organisation), keep the sample notifications.
 */
export function useLiveNotifications(enabled = true) {
  const hydrated = useSyncExternalStore(subscribe, () => useSessionStore.persist.hasHydrated(), () => false);
  const liveUser = useSessionStore((s) => s.liveUser);
  const devPersona = useSessionStore((s) => s.devPersona);
  const portal = useSessionStore((s) => s.user.portal);
  const live = liveAuthEnabled() && hydrated && Boolean(liveUser) && !devPersona && portal !== "platform_super_admin";
  const userId = liveUser?.id ?? null;

  useEffect(() => {
    if (!enabled || !hydrated) return;
    const store = useNotificationsStore.getState();
    if (!live) {
      store.showSample();
      return;
    }
    const load = () => {
      if (document.visibilityState === "visible") void useNotificationsStore.getState().loadLive(portal);
    };
    load();
    const timer = window.setInterval(load, NOTIFICATION_REFRESH_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [enabled, hydrated, live, portal, userId]);
}
