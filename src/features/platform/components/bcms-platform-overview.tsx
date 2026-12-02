"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Building2Icon } from "lucide-react";

import { StatCard } from "@/components/shared/stat-card";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fetchPlatformOverview } from "@/features/platform/services/bcms-organisations";
import { labelFromKey, type PlatformOverview } from "@/lib/bcms-api";

export type OverviewState =
  | { state: "loading" }
  | { state: "loaded"; overview: PlatformOverview }
  | { state: "failed"; message: string };

/** The dashboard from BCMS (`GET /platform/overview?months=5&limit=5`), with a reload. */
export function useBcmsPlatformOverview() {
  const [overview, setOverview] = useState<OverviewState>({ state: "loading" });

  const show = useCallback((result: Awaited<ReturnType<typeof fetchPlatformOverview>>) => {
    setOverview(result.ok ? { state: "loaded", overview: result.overview } : { state: "failed", message: result.message });
  }, []);

  const reload = useCallback(() => {
    setOverview({ state: "loading" });
    void fetchPlatformOverview().then(show);
  }, [show]);

  useEffect(() => {
    let current = true;
    void fetchPlatformOverview().then((result) => {
      if (current) show(result);
    });
    return () => {
      current = false;
    };
  }, [show]);

  return { overview, reload };
}

const number = (value: number) => value.toLocaleString("en-GB");

function statusVariant(status: string | null) {
  const s = (status ?? "").toLowerCase();
  if (s === "active") return "success" as const;
  if (s === "suspended") return "error" as const;
  return "info" as const;
}

/** The live dashboard: BCMS's headline counts, its monthly trend and the organisations it lists. */
export function LiveOverview({ overview }: { overview: PlatformOverview }) {
  const seriesKeys = [...new Set(overview.trend.flatMap((point) => Object.keys(point.values)))];
  const [seriesKey, setSeriesKey] = useState<string | null>(null);
  const key = seriesKey && seriesKeys.includes(seriesKey) ? seriesKey : seriesKeys[0];
  const peak = Math.max(1, ...overview.trend.map((point) => (key ? point.values[key] ?? 0 : 0)));
  const showUsers = overview.organisations.some((o) => o.users != null);

  return (
    <>
      {overview.stats.length > 0 ? (
        <div className="mb-10 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
          {overview.stats.slice(0, 8).map((stat) => (
            <StatCard key={stat.key} label={stat.label} value={number(stat.value)} icon={Building2Icon} />
          ))}
        </div>
      ) : null}

      <div className="mb-8 grid grid-cols-1 gap-8 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle>Monthly trend</CardTitle>
            {seriesKeys.length > 1 ? (
              <div className="flex flex-wrap gap-1" role="group" aria-label="Trend measure">
                {seriesKeys.map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={k === key}
                    onClick={() => setSeriesKey(k)}
                    className={
                      k === key
                        ? "rounded-md bg-navy px-2 py-1 text-[10px] font-bold text-white"
                        : "rounded-md bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-500"
                    }
                  >
                    {labelFromKey(k)}
                  </button>
                ))}
              </div>
            ) : null}
          </CardHeader>
          <CardContent>
            {overview.trend.length === 0 || !key ? (
              <p className="text-xs text-slate-500">BCMS returned no monthly figures.</p>
            ) : (
              <div className="flex items-end gap-3" aria-label={`${labelFromKey(key)} by month`} role="img">
                {overview.trend.map((point) => {
                  const value = point.values[key] ?? 0;
                  return (
                    <div key={point.label} className="flex flex-1 flex-col items-center gap-2">
                      <div className="flex h-36 w-full items-end rounded-lg bg-slate-50">
                        <div className="w-full rounded-lg bg-green-lime/80" style={{ height: `${Math.round((value / peak) * 100)}%` }} />
                      </div>
                      <span className="text-[10px] font-bold text-slate-400">{point.label}</span>
                      <span className="text-[10px] text-navy">{number(value)}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Organisations</CardTitle>
            <Link href="/platform/tenants" className="text-[10px] font-bold tracking-widest text-navy uppercase">
              Full Directory
            </Link>
          </CardHeader>
          <CardContent className="overflow-x-auto px-0">
            {overview.organisations.length === 0 ? (
              <p className="px-6 text-xs text-slate-500">BCMS listed no organisations.</p>
            ) : (
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border-slate text-[10px] font-bold tracking-[0.1em] text-slate-400 uppercase">
                    <th className="px-6 py-3">Organisation</th>
                    <th className="px-6 py-3">Tier</th>
                    {showUsers ? <th className="px-6 py-3 text-right">Users</th> : null}
                    <th className="px-6 py-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.organisations.map((org, index) => (
                    <tr key={org.id ?? `${org.name}-${index}`} className="border-b border-border-slate last:border-0">
                      <td className="px-6 py-3 font-bold text-navy">{org.name}</td>
                      <td className="px-6 py-3 text-xs text-slate-500">{org.subscriptionTier ?? "—"}</td>
                      {showUsers ? <td className="px-6 py-3 text-right">{org.users != null ? number(org.users) : "—"}</td> : null}
                      <td className="px-6 py-3 text-right">
                        {org.status ? (
                          <Badge variant={statusVariant(org.status)} className="capitalize">
                            {org.status}
                          </Badge>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
