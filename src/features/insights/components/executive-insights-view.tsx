"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowDownRightIcon, ArrowUpRightIcon, ChevronRightIcon, DownloadIcon } from "lucide-react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";

import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { executiveSummary, type ExecutiveSummary } from "@/features/capability/services/analytics";
import { WithCapabilityUser } from "@/features/capability/use-capability";
import { downloadWorkbookSheets } from "@/lib/spreadsheet";
import { cn } from "@/lib/utils";
import type { MockUser } from "@/types/user";

export const NAVY = "#102B4E";
export const LIME = "#72C900";
export const DEEP = "#258A35";
export const AMBER = "#F59E0B";
export const GRID = "#F1F5F9";
export const TICK = { fontSize: 10, fill: "#94A3B8" };
/** Below Level 1, then Levels 1–5 (reference palette). */
const LEVEL_COLORS = [AMBER, "#E2E8F0", "#CBD5E1", LIME, DEEP, NAVY];
const SHOWN_GAPS = 5;

/** Department health colour: strong, on track, needs attention. */
const healthColor = (match: number | null) => (match === null ? "#E2E8F0" : match >= 80 ? DEEP : match >= 70 ? LIME : AMBER);
export const pct = (value: number | null) => (value === null ? "—" : `${value}%`);
export const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

export function ExecutiveInsightsView() {
  return <WithCapabilityUser>{(user) => <ExecutiveInsights user={user} />}</WithCapabilityUser>;
}

function ExecutiveInsights({ user }: { user: MockUser }) {
  const [cycleId, setCycleId] = useState<string | undefined>(undefined);
  const s = executiveSummary(user, cycleId);

  return (
    <div className="mx-auto max-w-7xl space-y-8">
      <PageHeader
        breadcrumbs={<p className="text-[11px] font-bold tracking-[0.1em] text-slate-400 uppercase">Analytics / Executive Insights</p>}
        title="Organisational Capability Insights"
        description="High-level workforce capability health, assessment completion rates, and verified competency distribution."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {s.periods.length ? (
              <select
                aria-label="Period"
                className="h-10 rounded-lg border border-border-slate bg-white px-3 text-sm font-semibold text-navy"
                value={s.period?.id ?? ""}
                onChange={(e) => setCycleId(e.target.value)}
              >
                {s.periods.map((p) => (
                  <option key={p.id} value={p.id}>
                    Period: {p.name}
                  </option>
                ))}
              </select>
            ) : null}
            <Button type="button" disabled={!s.period} onClick={() => void exportSummary(s)}>
              <DownloadIcon className="size-4" aria-hidden />
              Export Executive Summary
            </Button>
          </div>
        }
      />

      {!s.period ? (
        <p className="rounded-2xl border border-dashed border-border-slate bg-white p-10 text-center text-sm text-slate-500">
          No released results yet. Figures appear when an HR Admin releases a cycle&apos;s results.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Kpi label="Overall Capability Score" value={pct(s.averageMatch)}>
              {s.change === null ? (
                <span className="text-xs text-slate-400">First released cycle</span>
              ) : (
                <span className={cn("inline-flex items-center gap-0.5 text-xs font-bold", s.change >= 0 ? "text-green-deep" : "text-red-600")}>
                  {s.change >= 0 ? <ArrowUpRightIcon className="size-3" aria-hidden /> : <ArrowDownRightIcon className="size-3" aria-hidden />}
                  {s.change >= 0 ? "+" : ""}
                  {s.change} pts
                </span>
              )}
            </Kpi>
            <Kpi label="Verified Talent Depth" value={s.people.toLocaleString()}>
              <span className="text-xs text-slate-400">{s.workforce ? `Of ${plural(s.workforce, "employee")}` : "With released results"}</span>
            </Kpi>
            <Kpi label="Assessment Completion" value={pct(s.completion.percent)}>
              <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                <div className="h-full bg-green-lime" style={{ width: `${s.completion.percent ?? 0}%` }} />
              </div>
            </Kpi>
            <Kpi label="Critical Gap Priority" value={pct(s.critical.percent)}>
              <span className="text-xs font-bold text-red-600">Skills At Risk</span>
            </Kpi>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Panel title="Capability Index Trend" note="Average capability match in each cycle with released results.">
              <div className="h-64" aria-hidden>
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={s.trend} margin={{ top: 10, right: 10, bottom: 0, left: -20 }}>
                    <CartesianGrid stroke={GRID} vertical={false} />
                    <XAxis dataKey="cycle" tick={TICK} tickLine={false} axisLine={false} />
                    <YAxis domain={[0, 100]} unit="%" tick={TICK} tickLine={false} axisLine={false} />
                    <Tooltip formatter={(v) => [`${v}%`, "Capability index"]} />
                    <Area
                      type="monotone"
                      dataKey="match"
                      stroke={NAVY}
                      strokeWidth={3}
                      fill="rgba(16, 43, 78, 0.04)"
                      dot={{ r: 4, fill: LIME, stroke: LIME }}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <p className="sr-only">{s.trend.map((t) => `${t.cycle}: ${pct(t.match)} from ${plural(t.people, "person")}`).join(". ")}</p>
            </Panel>

            <Panel title="Departmental Capability Health" note={`${s.period.name}. Green 80% and above, lime 70–79%, amber below 70%.`}>
              <div className="h-64" aria-hidden>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={s.departments} margin={{ top: 10, right: 10, bottom: 0, left: -20 }}>
                    <CartesianGrid stroke={GRID} vertical={false} />
                    <XAxis dataKey="department" tick={TICK} tickLine={false} axisLine={false} />
                    <YAxis domain={[0, 100]} unit="%" tick={TICK} tickLine={false} axisLine={false} />
                    <Tooltip formatter={(v) => [`${v}%`, "Capability match"]} cursor={{ fill: "#F8FAFC" }} />
                    <Bar dataKey="match" radius={[4, 4, 0, 0]} maxBarSize={56} isAnimationActive={false}>
                      {s.departments.map((d) => (
                        <Cell key={d.department} fill={healthColor(d.match)} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <p className="sr-only">{s.departments.map((d) => `${d.department}: ${pct(d.match)} from ${plural(d.people, "person")}`).join(". ")}</p>
            </Panel>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <Panel title="Proficiency Distribution" note={`${plural(s.critical.of, "verified skill result")}.`}>
              <div className="h-48" aria-hidden>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={s.proficiency.filter((p) => p.count)}
                      dataKey="count"
                      nameKey="label"
                      innerRadius="60%"
                      outerRadius="90%"
                      paddingAngle={1}
                      isAnimationActive={false}
                    >
                      {s.proficiency
                        .filter((p) => p.count)
                        .map((p) => (
                          <Cell key={p.level} fill={LEVEL_COLORS[p.level] ?? NAVY} />
                        ))}
                    </Pie>
                    <Tooltip formatter={(v, name) => [`${v}`, name]} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <ul className="mt-3 space-y-1.5 text-xs" aria-label="Proficiency distribution">
                {s.proficiency.map((p) => (
                  <li key={p.level} className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-slate-600">
                      <span className="size-2.5 rounded-sm" style={{ background: LEVEL_COLORS[p.level] ?? NAVY }} aria-hidden />
                      {p.level ? `${p.level} · ` : ""}
                      {p.label}
                    </span>
                    <span className="font-bold text-navy">{p.percent}%</span>
                  </li>
                ))}
              </ul>
            </Panel>

            <section aria-labelledby="top-gaps" className="rounded-2xl border border-border-slate bg-white shadow-sm lg:col-span-2">
              <div className="flex items-center justify-between gap-2 border-b border-border-slate p-6">
                <h2 id="top-gaps" className="font-bold text-navy">
                  High-Priority Skill Gaps
                </h2>
                <Link href="/insights/gaps" className={cn(buttonVariants({ variant: "secondary", size: "sm" }))}>
                  Full Analysis
                </Link>
              </div>
              {s.gaps.length ? (
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-[10px] font-bold tracking-widest text-slate-400 uppercase">
                    <tr>
                      <th className="px-6 py-3">Skill Domain</th>
                      <th className="px-6 py-3">Average Gap</th>
                      <th className="px-6 py-3">Impacted Employees</th>
                      <th className="px-6 py-3 text-right">Drilldown</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.gaps.slice(0, SHOWN_GAPS).map((g) => (
                      <tr key={g.skill} className="border-t border-border-slate">
                        <td className="px-6 py-4">
                          <p className="font-bold text-navy">{g.skill}</p>
                          <p className="text-xs text-slate-400">
                            Target: Level {g.averageRequired} • {g.category === "technical" ? "Technical" : "Behavioural"}
                          </p>
                        </td>
                        <td className="px-6 py-4">
                          <Badge variant={g.priority === "critical" ? "error" : "warning"}>-{g.averageGap} Levels</Badge>
                        </td>
                        <td className="px-6 py-4 text-slate-600">
                          {plural(g.affected.length, "Individual")}
                          <span className="block text-xs text-slate-400">of {g.people} assessed</span>
                        </td>
                        <td className="px-6 py-4 text-right">
                          <Link
                            href="/insights/gaps"
                            aria-label={`Drill down into ${g.skill}`}
                            className="inline-flex items-center gap-1 text-xs font-bold text-green-deep hover:underline"
                          >
                            Drill Down <ChevronRightIcon className="size-3" aria-hidden />
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="p-6 text-sm text-slate-500">No skill gaps in this period: everyone assessed meets their required levels.</p>
              )}
            </section>
          </div>

          <p className="text-xs text-slate-400">
            Figures use released, verified results only, never self-ratings. {s.period.name}: {plural(s.people, "person")} with results;{" "}
            {s.completion.submitted} of {s.completion.total} self-assessments submitted. Use them for development; they are not used alone to
            decide pay, promotion, discipline or dismissal.
          </p>
        </>
      )}
    </div>
  );
}

export function Kpi({ label, value, children }: { label: string; value: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-border-slate bg-white p-6 shadow-sm">
      <p className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">{label}</p>
      <div className="mt-3 flex items-end justify-between gap-2">
        <p className="text-3xl font-bold text-navy">{value}</p>
        {children}
      </div>
    </div>
  );
}

export function Panel({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="rounded-2xl border border-border-slate bg-white p-6 shadow-sm">
      <h2 className="font-bold text-navy">{title}</h2>
      <p className="mt-1 mb-4 text-xs text-slate-400">{note}</p>
      {children}
    </section>
  );
}

async function exportSummary(s: ExecutiveSummary) {
  try {
    await downloadWorkbookSheets(`bcms-executive-summary-${s.period!.name.replace(/\W+/g, "-").toLowerCase()}.xlsx`, [
      {
        sheetName: "Summary",
        columns: [
          { header: "Measure", width: 32, value: (r) => r.measure },
          { header: "Value", width: 18, value: (r) => r.value },
          { header: "Basis", width: 48, value: (r) => r.basis },
        ],
        rows: [
          { measure: "Period", value: s.period!.name, basis: "Released, verified results only" },
          { measure: "Overall Capability Score", value: pct(s.averageMatch), basis: s.change === null ? "First released cycle" : `${s.change >= 0 ? "+" : ""}${s.change} pts on the previous cycle` },
          { measure: "Verified Talent Depth", value: s.people, basis: s.workforce ? `Of ${s.workforce} employees` : "People with released results" },
          { measure: "Assessment Completion", value: pct(s.completion.percent), basis: `${s.completion.submitted} of ${s.completion.total} self-assessments submitted` },
          { measure: "Critical Gap Priority", value: pct(s.critical.percent), basis: `${s.critical.count} of ${s.critical.of} verified skill results` },
        ],
      },
      {
        sheetName: "Departments",
        columns: [
          { header: "Department", width: 30, value: (r) => r.department },
          { header: "Capability match", width: 18, value: (r) => r.match },
          { header: "People", width: 10, value: (r) => r.people },
        ],
        rows: s.departments.map((d) => ({ department: d.department, match: pct(d.match), people: d.people })),
      },
      {
        sheetName: "Skill gaps",
        columns: [
          { header: "Skill", width: 34, value: (r) => r.skill },
          { header: "Category", width: 14, value: (r) => r.category },
          { header: "Target level", width: 14, value: (r) => r.target },
          { header: "Average level", width: 14, value: (r) => r.level },
          { header: "Average gap", width: 14, value: (r) => r.gap },
          { header: "Impacted", width: 12, value: (r) => r.impacted },
          { header: "Assessed", width: 12, value: (r) => r.people },
        ],
        rows: s.gaps.map((g) => ({
          skill: g.skill,
          category: g.category === "technical" ? "Technical" : "Behavioural",
          target: g.averageRequired,
          level: g.averageLevel,
          gap: g.averageGap,
          impacted: g.affected.length,
          people: g.people,
        })),
      },
      {
        sheetName: "Proficiency",
        columns: [
          { header: "Level", width: 22, value: (r) => r.label },
          { header: "Skill results", width: 14, value: (r) => r.count },
          { header: "Share", width: 10, value: (r) => r.share },
        ],
        rows: s.proficiency.map((p) => ({ label: p.level ? `${p.level} · ${p.label}` : p.label, count: p.count, share: `${p.percent}%` })),
      },
    ]);
    toast.success("Executive summary downloaded");
  } catch {
    toast.error("Could not create the summary. Please try again.");
  }
}
