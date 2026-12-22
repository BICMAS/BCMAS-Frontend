"use client";

import { useEffect, useState } from "react";

import { liveAuthEnabled } from "@/features/authentication/services/live-auth";
import { useSessionStore } from "@/stores/session-store";

import { createAssessmentDelivery, type AssessmentDelivery } from "../../delivery";

/**
 * The assessment delivery adapter (injected in tests; created for the configured mode otherwise):
 * BCMS for someone signed in through it, the sample data for a sample persona.
 */
export function useAssessmentDelivery(injected?: AssessmentDelivery): AssessmentDelivery | null {
  const live = useSessionStore((s) => liveAuthEnabled() && s.liveUser !== null);
  const [created, setCreated] = useState<{ live: boolean; delivery: AssessmentDelivery } | null>(null);
  useEffect(() => {
    if (injected) return;
    let cancelled = false;
    void createAssessmentDelivery({ live }).then((delivery) => {
      if (!cancelled) setCreated({ live, delivery });
    });
    return () => {
      cancelled = true;
    };
  }, [injected, live]);
  return injected ?? (created?.live === live ? created.delivery : null);
}
