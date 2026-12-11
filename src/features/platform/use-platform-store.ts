"use client";

import { useSyncExternalStore } from "react";

import {
  entitlementsFromCodes,
  platformRevision,
  subscribePlatform,
  tenantForOrganisation,
} from "@/features/platform/services/mock-platform";
import { useSessionStore } from "@/stores/session-store";

export function usePlatformRevision() {
  return useSyncExternalStore(subscribePlatform, platformRevision, () => 0);
}

/**
 * Features the Platform Super Admin enabled for an organisation's tenant, or null when they are not
 * known (or before hydration) — null means "show everything". For someone signed in through BCMS they
 * come from BCMS with the session; an empty list there means no features. Otherwise, from the samples.
 */
export function useTenantEntitlements(organisationId: string): string[] | null {
  // -1 on the server: tenant data lives in browser storage, so menus are filtered after hydration.
  const revision = useSyncExternalStore(subscribePlatform, platformRevision, () => -1);
  const liveUser = useSessionStore((s) => s.liveUser);
  if (revision === -1) return null;
  if (liveUser) return liveUser.features ? entitlementsFromCodes(liveUser.features) : null;
  return tenantForOrganisation(organisationId)?.entitlements ?? null;
}
