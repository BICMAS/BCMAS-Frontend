"use client";

import { useState, type FormEvent } from "react";
import { SearchIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { BcmsTenant } from "@/lib/bcms-api";

type Lookup =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "found"; tenant: BcmsTenant }
  | { state: "failed"; message: string };

function statusVariant(status: string) {
  const s = status.toLowerCase();
  if (s === "active") return "success" as const;
  if (s === "suspended" || s === "disabled" || s === "deleted") return "error" as const;
  if (s === "pending" || s === "provisioning") return "info" as const;
  return "warning" as const;
}

/** Looks up a tenant by its address in the BCMS backend, through this app's /api/bcms/tenants route. */
export async function fetchBcmsTenant(slug: string): Promise<{ ok: true; tenant: BcmsTenant } | { ok: false; message: string }> {
  let response: Response;
  try {
    response = await fetch(`/api/bcms/tenants/${encodeURIComponent(slug.trim())}`, { cache: "no-store" });
  } catch {
    return { ok: false, message: "Could not reach BCMS. Check your connection and try again." };
  }
  const body = (await response.json().catch(() => null)) as { tenant?: BcmsTenant; error?: { message?: string } } | null;
  if (response.ok && body?.tenant) return { ok: true, tenant: body.tenant };
  return { ok: false, message: body?.error?.message ?? "The lookup failed. Try again." };
}

export function BcmsTenantLookup() {
  const [slug, setSlug] = useState("acme");
  const [lookup, setLookup] = useState<Lookup>({ state: "idle" });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!slug.trim()) return;
    setLookup({ state: "loading" });
    const result = await fetchBcmsTenant(slug);
    setLookup(result.ok ? { state: "found", tenant: result.tenant } : { state: "failed", message: result.message });
  }

  return (
    <section className="mb-4 rounded-xl border border-border-slate bg-white p-4" aria-labelledby="bcms-lookup-title">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="bcms-lookup-title" className="text-sm font-bold text-navy">
            BCMS tenant lookup
          </h2>
          <p className="mt-1 text-xs text-slate-500">Check a tenant address against the live BCMS backend.</p>
        </div>
        <form onSubmit={submit} className="flex gap-2">
          <div className="relative w-56">
            <SearchIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <Input
              value={slug}
              onChange={(event) => setSlug(event.target.value)}
              placeholder="Tenant address, e.g. acme"
              className="pl-9"
              aria-label="Tenant address"
              maxLength={63}
            />
          </div>
          <Button type="submit" disabled={lookup.state === "loading" || !slug.trim()}>
            {lookup.state === "loading" ? "Looking up…" : "Look up"}
          </Button>
        </form>
      </div>

      <div aria-live="polite">
        {lookup.state === "found" ? (
          <div className="mt-4 flex items-center gap-3 rounded-lg bg-slate-50 p-3">
            <div className="flex-1">
              <p className="font-bold text-navy">{lookup.tenant.name}</p>
              <p className="font-mono text-[10px] text-slate-400">Address: {lookup.tenant.slug}</p>
            </div>
            <Badge variant={statusVariant(lookup.tenant.status)} className="capitalize">
              {lookup.tenant.status}
            </Badge>
          </div>
        ) : null}
        {lookup.state === "failed" ? <p className="mt-4 text-xs font-bold text-error">{lookup.message}</p> : null}
      </div>
    </section>
  );
}
