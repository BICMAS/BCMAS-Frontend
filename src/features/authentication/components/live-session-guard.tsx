"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { toast } from "sonner";

import { isPublicPath } from "@/lib/bcms-api/public-paths";
import { useSessionStore } from "@/stores/session-store";

import { fetchLiveSession, liveAuthEnabled } from "../services/live-auth";

/**
 * When sign-in is live, checks the session with the backend (/auth/me) on each page the person
 * opens: it refreshes their details, or sends them to sign in when the session has ended. When the
 * backend cannot answer, the page stays as it is. A Dev role persona is left in place while signed in.
 */
export function LiveSessionGuard() {
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    if (!liveAuthEnabled() || !pathname || pathname === "/" || isPublicPath(pathname)) return;
    let cancelled = false;
    void fetchLiveSession().then((session) => {
      if (cancelled) return;
      const store = useSessionStore.getState();
      if (session.status === "signed-in") {
        // A sample persona picked with Dev role stays until "Back to my account".
        if (store.devPersona) return;
        // Only when something changed, so pages do not re-render for nothing.
        if (JSON.stringify(store.liveUser) !== JSON.stringify(session.user)) store.setLiveUser(session.user);
      } else if (session.status === "signed-out") {
        const hadSession = store.liveUser !== null;
        store.clearLiveUser();
        if (hadSession) toast.message("Your session has ended. Please sign in again.");
        router.replace(`/login?next=${encodeURIComponent(pathname)}`);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [pathname, router]);
  return null;
}
