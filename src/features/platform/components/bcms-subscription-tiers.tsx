"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCwIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { SubscriptionTier } from "@/lib/bcms-api";

export type TiersState =
  | { state: "loading" }
  | { state: "loaded"; tiers: SubscriptionTier[] }
  | { state: "failed"; message: string };

/** The subscription tiers BCMS offers, through this app's /api/bcms/organisations/subscription-tiers route. */
export async function fetchSubscriptionTiers(): Promise<{ ok: true; tiers: SubscriptionTier[] } | { ok: false; message: string }> {
  let response: Response;
  try {
    response = await fetch("/api/bcms/organisations/subscription-tiers", { cache: "no-store" });
  } catch {
    return { ok: false, message: "Could not reach BCMS. Check your connection and try again." };
  }
  const body = (await response.json().catch(() => null)) as { tiers?: SubscriptionTier[]; error?: { message?: string } } | null;
  if (response.ok && Array.isArray(body?.tiers)) return { ok: true, tiers: body.tiers };
  return { ok: false, message: body?.error?.message ?? "Could not load subscription tiers. Try again." };
}

export type BcmsTiers = { tiers: TiersState; reload: () => void };

/** Loads the BCMS subscription tiers once, for the tier panel and the provisioning form to share. */
export function useBcmsSubscriptionTiers(): BcmsTiers {
  const [tiers, setTiers] = useState<TiersState>({ state: "loading" });

  const show = useCallback((result: Awaited<ReturnType<typeof fetchSubscriptionTiers>>) => {
    setTiers(result.ok ? { state: "loaded", tiers: result.tiers } : { state: "failed", message: result.message });
  }, []);

  const reload = useCallback(() => {
    setTiers({ state: "loading" });
    void fetchSubscriptionTiers().then(show);
  }, [show]);

  // First load: the state starts as "loading", so only the result is set, once it arrives.
  useEffect(() => {
    let current = true;
    void fetchSubscriptionTiers().then((result) => {
      if (current) show(result);
    });
    return () => {
      current = false;
    };
  }, [show]);

  return { tiers, reload };
}

export function BcmsSubscriptionTiers({ tiers, reload }: BcmsTiers) {
  return (
    <section className="mb-8 rounded-2xl border border-border-slate bg-white p-6 shadow-sm" aria-labelledby="bcms-tiers-title">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="bcms-tiers-title" className="text-sm font-bold tracking-wider text-navy uppercase">
            Subscription tiers in BCMS
          </h2>
          <p className="mt-1 text-xs text-slate-500">The plans the BCMS backend offers today.</p>
        </div>
        <Button type="button" variant="secondary" size="sm" className="gap-2" disabled={tiers.state === "loading"} onClick={reload}>
          <RefreshCwIcon className="size-3.5" aria-hidden />
          Refresh
        </Button>
      </div>

      <div aria-live="polite" aria-busy={tiers.state === "loading"} className="mt-4">
        {tiers.state === "loading" ? <p className="text-xs text-slate-500">Loading tiers…</p> : null}
        {tiers.state === "failed" ? <p className="text-xs font-bold text-error">{tiers.message}</p> : null}
        {tiers.state === "loaded" && tiers.tiers.length === 0 ? (
          <p className="text-xs text-slate-500">BCMS has no subscription tiers yet.</p>
        ) : null}
        {tiers.state === "loaded" && tiers.tiers.length > 0 ? (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {tiers.tiers.map((tier) => (
              <li key={tier.id} className="rounded-xl border border-border-slate p-4">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-bold text-navy">{tier.name}</p>
                  {tier.code && tier.code !== tier.name ? <Badge variant="outline">{tier.code}</Badge> : null}
                </div>
                {tier.price ? (
                  <p className="mt-1 text-xs font-bold text-navy">
                    {tier.price}
                    {tier.billingPeriod ? <span className="font-normal text-slate-500"> / {tier.billingPeriod}</span> : null}
                  </p>
                ) : null}
                {tier.description ? <p className="mt-2 text-xs text-slate-500">{tier.description}</p> : null}
                {tier.maxUsers != null ? <p className="mt-2 text-[10px] text-slate-500">Up to {tier.maxUsers.toLocaleString()} users</p> : null}
                {tier.features.length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-1">
                    {tier.features.map((feature) => (
                      <Badge key={feature} variant="info">
                        {feature}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
