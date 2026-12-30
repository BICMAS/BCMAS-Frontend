"use client";

import { liveAuthEnabled } from "@/features/authentication/services/live-auth";
import { useBcms } from "@/lib/bcms-client/hooks";
import type { AvatarUsage } from "@/lib/bcms-client/types";

/** The person's video coach minutes left this month, as BCMS counts them (GET /avatar/usage), for either provider. */
export function VideoMinutes({ provider }: { provider: string | null }) {
  const usage = useBcms<AvatarUsage>(liveAuthEnabled() && provider !== null ? "/avatar/usage" : null).data;
  if (!usage) return null;
  return (
    <p className="text-xs text-slate-500">
      {usage.remainingMinutes} of {usage.allowanceMinutes} video coach minutes left this month.
    </p>
  );
}
