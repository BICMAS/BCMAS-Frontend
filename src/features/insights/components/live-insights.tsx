"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { DownloadIcon } from "lucide-react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";

import { BcmsProblem } from "@/components/bcms/parts";
import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { downloadText } from "@/features/capability/use-capability";
import { query } from "@/lib/bcms-client";
import { useBcms, type BcmsResource } from "@/lib/bcms-client/hooks";
import { LEVEL_NAMES } from "@/lib/bcms-client/levels";
import { indentedDepartments } from "@/features/organisation/services/department-tree";
import { downloadWorkbookSheets } from "@/lib/spreadsheet";
import { cn } from "@/lib/utils";
import { useSessionStore } from "@/stores/session-store";

import {
  belowRequired,
  categoryLabel,
  gapPriority,
  metPct,
  periodChoices,
  periodLabel,
  type Health,
  type InsightsGap,
  type InsightsGaps,
  type InsightsLearning,
  type InsightsOverview,
} from "../services/live-insights";
import { AMBER, DEEP, GRID, Kpi, LIME, NAVY, Panel, pct, plural, TICK } from "./executive-insights-view";
import { LearningReportScreen, type LearningReport } from "./learning-report-view";

type Departments = { departments: { id: string; name: string; parent?: { id: string } | null }[] };

const SHOWN_GAPS = 5;
const people = (n: number) => `${n.toLocaleString()} ${n === 1 ? "person" : "people"}`;
const SELECT = "h-10 rounded-lg border border-border-slate bg-white px-3 text-sm font-semibold text-navy";
const HEALTH_COLOR: Record<Health, string> = { healthy: DEEP, needs_attention: LIME, at_risk: AMBER, no_data: "#E2E8F0" };
/** Levels 0 (none) to 7. */
const LEVEL_COLORS = [AMBER, "#E2E8F0", "#CBD5E1", "#94A3B8", LIME, DEEP, "#1E4D7B", NAVY];
const PRIORITY = { critical: ["Critical", "error"], moderate: ["Moderate", "warning"] } as const;

/** Waits for every resource; shows the first problem, with Try again reloading them all. */
function Waiting({ resources }: { resources: Pick<BcmsResource<unknown>, "error" | "reload">[] }) {
  const failed = resources.find((r) => r.error)?.error;
  if (failed) return <BcmsProblem error={failed} onRetry={() => resources.forEach((r) => r.reload())} />;
  return <LoadingSkeleton variant="table" rows={5} />;
}

function usePeriod() {
  const choices = useMemo(() => periodChoices(new Date()), []);
  const [id, setId] = useState(choices[0]!.id);
  const period = choices.find((c) => c.id === id) ?? choices[0]!;
  const select = (
    <select aria-label="Period" className={SELECT} value={period.id} onChange={(e) => setId(e.target.value)}>
      {choices.map((p) => (
        <option key={p.id} value={p.id}>
          Period: {p.name}
        </option>
      ))}
    </select>
  );
  return { period, select };
}

function DepartmentSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const departments = useBcms<Departments>("/org/departments");
  const list = useMemo(() => indentedDepartments(departments.data?.departments ?? []), [departments.data]);
  return (
    <select aria-label="Department" className={SELECT} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">All departments</option>
      {list.map((d) => (
        <option key={d.id} value={d.id}>
          {d.label}
        </option>
      ))}
    </select>
  );
}

// ---------------------------------------------------------------------------------------------
// Executive Insights
// ---------------------------------------------------------------------------------------------

/** The organisation's capability from BCMS (`/insights/overview` and `/insights/gaps`). */
export function LiveExecutiveInsights() {
  const [departmentId, setDepartmentId] = useState("");
  const { period, select } = usePeriod();
  const filters = { departmentId: departmentId || undefined, from: period.from, to: period.to };
  const overview = useBcms<InsightsOverview>(`/insights/overview${query(filters)}`);
  const gaps = useBcms<InsightsGaps>(`/insights/gaps${query({ ...filters, limit: 10 })}`);
  const o = overview.data;
  const g = gaps.data;

  return (
    <div className="mx-auto max-w-7xl space-y-8">
      <PageHeader
        breadcrumbs={<p className="text-[11px] font-bold tracking-[0.1em] text-slate-400 uppercase">Analytics / Executive Insights</p>}
        title="Organisational Capability Insights"
        description="High-level workforce capability health, assessment completion rates, and verified competency distribution."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <DepartmentSelect value={departmentId} onChange={setDepartmentId} />
            {select}
            <Button type="button" disabled={!o || !g} onClick={() => o && g && void exportSummary(o, g)}>
              <DownloadIcon className="size-4" aria-hidden />
              Export Executive Summary
            </Button>
          </div>
        }
      />

      {!o || !g ? (
        <Waiting resources={[overview, gaps]} />
      ) : !o.people ? (
        <p className="rounded-2xl border border-dashed border-border-slate bg-white p-10 text-center text-sm text-slate-500">
          No verified results yet. Figures appear when managers verify their team&apos;s assessments.
        </p>
      ) : (
        <ExecutiveFigures o={o} g={g} />
      )}
    </div>
  );
}

function ExecutiveFigures({ o, g }: { o: InsightsOverview; g: InsightsGaps }) {
  const below = belowRequired(o);
  const distribution = g.distribution.verified;
  const results = distribution.reduce((sum, d) => sum + d.count, 0);
  const departments = o.departments.filter((d) => d.people > 0);

  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Overall Capability Score" value={pct(o.capabilityScore)}>
          <span className="text-xs text-slate-400">{people(o.people)} in scope</span>
        </Kpi>
        <Kpi label="Verified Talent Depth" value={pct(o.coverage)}>
          <span className="text-xs text-slate-400">
            {o.skillsVerified.toLocaleString()} of {plural(o.skillsRequired, "skill")} verified
          </span>
        </Kpi>
        <Kpi label="Assessment Completion" value={pct(o.assessmentCompletion.rate)}>
          <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100" aria-hidden>
            <div className="h-full bg-green-lime" style={{ width: `${o.assessmentCompletion.rate ?? 0}%` }} />
          </div>
        </Kpi>
        <Kpi label="Critical Gap Priority" value={pct(below)}>
          <span className="text-xs font-bold text-red-600">Skills At Risk</span>
        </Kpi>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Panel title="Capability Index Trend" note="Average verified level (0–7) of the verifications made each month.">
          <div className="h-64" aria-hidden>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={o.trend} margin={{ top: 10, right: 10, bottom: 0, left: -20 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="label" tick={TICK} tickLine={false} axisLine={false} />
                <YAxis domain={[0, 7]} tick={TICK} tickLine={false} axisLine={false} />
                <Tooltip formatter={(v) => [`${v}`, "Average verified level"]} />
                <Area
                  type="monotone"
                  dataKey="averageVerifiedLevel"
                  connectNulls
                  stroke={NAVY}
                  strokeWidth={3}
                  fill="rgba(16, 43, 78, 0.04)"
                  dot={{ r: 4, fill: LIME, stroke: LIME }}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <p className="sr-only">
            {o.trend.map((t) => `${t.label}: ${t.averageVerifiedLevel ?? "no verifications"} from ${plural(t.verifications, "verification")}`).join(". ")}
          </p>
        </Panel>

        <Panel title="Departmental Capability Health" note="Green 80% and above, lime 60–79%, amber below 60%.">
          <div className="h-64" aria-hidden>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={departments} margin={{ top: 10, right: 10, bottom: 0, left: -20 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="shortName" tick={TICK} tickLine={false} axisLine={false} />
                <YAxis domain={[0, 100]} unit="%" tick={TICK} tickLine={false} axisLine={false} />
                <Tooltip formatter={(v) => [`${v}%`, "Capability match"]} cursor={{ fill: "#F8FAFC" }} />
                <Bar dataKey="capabilityScore" radius={[4, 4, 0, 0]} maxBarSize={56} isAnimationActive={false}>
                  {departments.map((d) => (
                    <Cell key={d.id} fill={HEALTH_COLOR[d.health]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="sr-only">{departments.map((d) => `${d.name}: ${pct(d.capabilityScore)} from ${people(d.people)}`).join(". ")}</p>
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Panel title="Proficiency Distribution" note={`${plural(results, "verified skill result")}.`}>
          <div className="h-48" aria-hidden>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={distribution.filter((d) => d.count).map((d) => ({ ...d, label: `${d.level} · ${LEVEL_NAMES[d.level] ?? "Level"}` }))}
                  dataKey="count"
                  nameKey="label"
                  innerRadius="60%"
                  outerRadius="90%"
                  paddingAngle={1}
                  isAnimationActive={false}
                >
                  {distribution
                    .filter((d) => d.count)
                    .map((d) => (
                      <Cell key={d.level} fill={LEVEL_COLORS[d.level] ?? NAVY} />
                    ))}
                </Pie>
                <Tooltip formatter={(v, name) => [`${v}`, name]} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <ul className="mt-3 space-y-1.5 text-xs" aria-label="Proficiency distribution">
            {distribution.map((d) => (
              <li key={d.level} className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-slate-600">
                  <span className="size-2.5 rounded-sm" style={{ background: LEVEL_COLORS[d.level] ?? NAVY }} aria-hidden />
                  {d.level} · {LEVEL_NAMES[d.level] ?? "Level"}
                </span>
                <span className="font-bold text-navy">{results ? Math.round((100 * d.count) / results) : 0}%</span>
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
          {g.largestGaps.length ? (
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-[10px] font-bold tracking-widest text-slate-400 uppercase">
                <tr>
                  <th className="px-6 py-3">Skill Domain</th>
                  <th className="px-6 py-3">Average Gap</th>
                  <th className="px-6 py-3">Impacted Employees</th>
                </tr>
              </thead>
              <tbody>
                {g.largestGaps.slice(0, SHOWN_GAPS).map((gap) => (
                  <tr key={gap.skillKey} className="border-t border-border-slate">
                    <td className="px-6 py-4">
                      <p className="font-bold text-navy">{gap.name}</p>
                      <p className="text-xs text-slate-400">
                        Target: Level {gap.averageRequired ?? "—"} • {categoryLabel(gap.category)}
                      </p>
                    </td>
                    <td className="px-6 py-4">
                      <Badge variant={PRIORITY[gapPriority(gap)][1]}>-{gap.averageGap} Levels</Badge>
                    </td>
                    <td className="px-6 py-4 text-slate-600">
                      {plural(gap.belowRequired, "Individual")}
                      <span className="block text-xs text-slate-400">of {gap.assessed} assessed</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="p-6 text-sm text-slate-500">No skill gaps: everyone assessed meets their required levels.</p>
          )}
        </section>
      </div>

      <p className="text-xs text-slate-400">
        Figures use verified results only, never self-ratings. Capability figures are everyone&apos;s current verified levels; activity (verifications and
        assessments) covers {periodLabel(o.period)}: {o.assessmentCompletion.submitted} of {o.assessmentCompletion.total} self-assessments submitted. Use
        them for development; they are not used alone to decide pay, promotion, discipline or dismissal.
      </p>
    </>
  );
}

async function exportSummary(o: InsightsOverview, g: InsightsGaps) {
  const below = belowRequired(o);
  const results = g.distribution.verified.reduce((sum, d) => sum + d.count, 0);
  try {
    await downloadWorkbookSheets(`bcms-executive-summary-${o.period.from}-to-${o.period.to}.xlsx`, [
      {
        sheetName: "Summary",
        columns: [
          { header: "Measure", width: 32, value: (r) => r.measure },
          { header: "Value", width: 18, value: (r) => r.value },
          { header: "Basis", width: 48, value: (r) => r.basis },
        ],
        rows: [
          { measure: "Period", value: periodLabel(o.period), basis: "Verified results only" },
          { measure: "Overall Capability Score", value: pct(o.capabilityScore), basis: `${o.people} people in scope` },
          { measure: "Verified Talent Depth", value: pct(o.coverage), basis: `${o.skillsVerified} of ${o.skillsRequired} required skills verified` },
          {
            measure: "Assessment Completion",
            value: pct(o.assessmentCompletion.rate),
            basis: `${o.assessmentCompletion.submitted} of ${o.assessmentCompletion.total} self-assessments submitted`,
          },
          { measure: "Critical Gap Priority", value: pct(below), basis: "Verified skill results below the required level" },
        ],
      },
      {
        sheetName: "Departments",
        columns: [
          { header: "Department", width: 30, value: (r) => r.name },
          { header: "Capability match", width: 18, value: (r) => r.match },
          { header: "People", width: 10, value: (r) => r.people },
          { header: "Skills verified", width: 16, value: (r) => r.coverage },
          { header: "Skills below required", width: 20, value: (r) => r.below },
          { header: "Assessment completion", width: 22, value: (r) => r.completion },
        ],
        rows: o.departments.map((d) => ({
          name: d.name,
          match: pct(d.capabilityScore),
          people: d.people,
          coverage: pct(d.coverage),
          below: d.skillsBelowRequired,
          completion: pct(d.assessmentCompletion),
        })),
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
          { header: "Assessed", width: 12, value: (r) => r.assessed },
        ],
        rows: g.largestGaps.map((gap) => ({
          skill: gap.name,
          category: categoryLabel(gap.category),
          target: gap.averageRequired,
          level: gap.averageVerified,
          gap: gap.averageGap,
          impacted: gap.belowRequired,
          assessed: gap.assessed,
        })),
      },
      {
        sheetName: "Proficiency",
        columns: [
          { header: "Level", width: 22, value: (r) => r.label },
          { header: "Skill results", width: 14, value: (r) => r.count },
          { header: "Share", width: 10, value: (r) => r.share },
        ],
        rows: g.distribution.verified.map((d) => ({
          label: `${d.level} · ${LEVEL_NAMES[d.level] ?? "Level"}`,
          count: d.count,
          share: `${results ? Math.round((100 * d.count) / results) : 0}%`,
        })),
      },
    ]);
    toast.success("Executive summary downloaded");
  } catch {
    toast.error("Could not create the summary. Please try again.");
  }
}

// ---------------------------------------------------------------------------------------------
// Gap Analysis
// ---------------------------------------------------------------------------------------------

/** Capability gaps by department from BCMS (`/insights/overview` and `/insights/gaps`). */
export function LiveGapAnalysis() {
  const isManager = useSessionStore((s) => s.user.portal) === "line_manager";
  const [departmentId, setDepartmentId] = useState("");
  const overview = useBcms<InsightsOverview>("/insights/overview");
  const gaps = useBcms<InsightsGaps>(`/insights/gaps${query({ departmentId: departmentId || undefined, limit: 50 })}`);
  const o = overview.data;
  const g = gaps.data;
  const departments = o?.departments.filter((d) => d.people > 0) ?? [];
  const chosen = departments.find((d) => d.id === departmentId);
  const scope = chosen ? { name: chosen.name, people: chosen.people, score: chosen.capabilityScore } : o ? { name: "All departments", people: o.people, score: o.capabilityScore } : null;
  const deficits = g?.largestGaps ?? [];
  const strongest = [...(g?.byCategory ?? [])].filter((c) => c.averageGap !== null && c.assessed > 0).sort((a, b) => a.averageGap! - b.averageGap!)[0] ?? null;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        breadcrumbs={<p className="text-[11px] font-bold tracking-[0.1em] text-slate-400 uppercase">Analytics Hub / Gap Analysis</p>}
        title="Team Capability & Gaps"
        description={
          isManager
            ? "View your team's verified capability strengths, identify critical skill gaps and monitor progress against role requirements."
            : "Team strengths and capability gaps from verified results."
        }
        actions={
          <Button
            type="button"
            variant="secondary"
            disabled={!scope?.people || !g}
            onClick={() =>
              scope &&
              downloadText("capability-gaps.txt", [
                `${scope.name}: ${pct(scope.score)} average match, ${scope.people} people`,
                ...deficits.map((s) => `${s.name}: average level ${s.averageVerified ?? "—"} of ${s.averageRequired ?? "—"}, gap ${s.averageGap}, ${metPct(s)}% met`),
              ])
            }
          >
            Full Report
          </Button>
        }
      />
      {!o || !g || !scope ? (
        <Waiting resources={[overview, gaps]} />
      ) : !o.people ? (
        <p className="rounded-2xl border border-dashed border-border-slate p-8 text-center text-sm text-slate-500">
          No verified results yet. Figures appear when managers verify their team&apos;s assessments.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {[{ id: "", name: "All departments" }, ...departments].map((d) => (
              <button
                key={d.id || "all"}
                type="button"
                aria-pressed={departmentId === d.id}
                className={
                  departmentId === d.id
                    ? "rounded-lg bg-navy px-3 py-2 text-xs font-bold text-white"
                    : "rounded-lg border border-border-slate bg-white px-3 py-2 text-xs font-bold text-navy"
                }
                onClick={() => setDepartmentId(d.id)}
              >
                {d.name}
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-500">
            Based on {scope.people} {scope.people === 1 ? "person" : "people"} with verified results.
            {scope.people < 5 ? " A small group: read averages with care." : ""}
          </p>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-2xl bg-navy p-6 text-white">
              <p className="text-4xl font-bold">{pct(scope.score)}</p>
              <p className="text-sm">{isManager ? "Avg Team Capability Match" : "Average capability match"}</p>
            </div>
            <div className="rounded-2xl border border-border-slate bg-white p-6">
              <p className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">Strongest Team Capability</p>
              <p className="mt-2 text-lg font-bold text-navy">{strongest ? categoryLabel(strongest.category) : "None"}</p>
              {strongest ? (
                <p className="text-sm text-slate-500">
                  Average gap {strongest.averageGap} level{strongest.averageGap === 1 ? "" : "s"}, {strongest.assessed - strongest.belowRequired} of{" "}
                  {strongest.assessed} at the required level
                </p>
              ) : null}
            </div>
            <GapHighlight gap={deficits[0] ?? null} />
          </div>
          <section className="rounded-2xl border border-border-slate bg-white p-6">
            <h2 className="font-bold text-navy">People at their required level</h2>
            <div className="mt-4 space-y-3">
              {deficits.map((s) => (
                <div key={s.skillKey}>
                  <div className="mb-1 flex justify-between text-xs font-bold text-navy">
                    <span>{s.name}</span>
                    <span>
                      {metPct(s)}% of {s.assessed}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-green-lime" style={{ width: `${metPct(s)}%` }} />
                  </div>
                </div>
              ))}
              {deficits.length ? null : <p className="text-sm text-slate-500">Everyone assessed is at their required level.</p>}
            </div>
          </section>
          <section className="overflow-x-auto rounded-xl border border-border-slate bg-white">
            <h2 className="border-b border-border-slate px-6 py-4 text-sm font-bold tracking-wider text-navy uppercase">Target Capability Deficits</h2>
            <table className="w-full text-left text-sm">
              <thead className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">
                <tr>
                  {["Skill Domain", "Average gap", "Employees affected", "Priority"].map((heading) => (
                    <th key={heading} className="px-6 py-3">
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {deficits.map((s) => (
                  <tr key={s.skillKey} className="border-t border-border-slate">
                    <td className="px-6 py-4 font-bold text-navy">{s.name}</td>
                    <td className="px-6 py-4">
                      {s.averageGap} level{s.averageGap === 1 ? "" : "s"}
                    </td>
                    <td className="px-6 py-4">
                      {s.belowRequired} of {s.assessed}
                    </td>
                    <td className="px-6 py-4">
                      <Badge variant={PRIORITY[gapPriority(s)][1]}>{PRIORITY[gapPriority(s)][0]}</Badge>
                    </td>
                  </tr>
                ))}
                {deficits.length ? null : (
                  <tr>
                    <td colSpan={4} className="px-6 py-6 text-center text-slate-500">
                      No gaps in verified results.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>
          {isManager && deficits.length ? (
            <section className="rounded-2xl border border-border-slate bg-white p-6">
              <h2 className="font-bold text-navy">Team Developmental Actions</h2>
              <p className="text-xs text-slate-400">From the largest gaps in verified results.</p>
              <ul className="mt-4 divide-y divide-border-slate">
                {deficits.slice(0, 3).map((s) => (
                  <li key={s.skillKey}>
                    <Link href="/ai/plans" className="flex items-center justify-between gap-4 py-3 hover:bg-slate-50">
                      <span>
                        <span className="block text-sm font-bold text-navy">Close the {s.name} gap</span>
                        <span className="text-xs text-slate-500">Review development plans for the {people(s.belowRequired)} below the required level.</span>
                      </span>
                      <Badge variant={PRIORITY[gapPriority(s)][1]}>{PRIORITY[gapPriority(s)][0]}</Badge>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

function GapHighlight({ gap }: { gap: InsightsGap | null }) {
  return (
    <div className="rounded-2xl border border-border-slate bg-white p-6">
      <p className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">Largest Capability Gap</p>
      <p className="mt-2 text-lg font-bold text-navy">{gap?.name ?? "None"}</p>
      {gap ? (
        <p className="text-sm text-slate-500">
          Average level {gap.averageVerified ?? "—"}, required {gap.averageRequired ?? "—"}
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Learning Report
// ---------------------------------------------------------------------------------------------

export function learningReport(l: InsightsLearning): LearningReport {
  const { training, trainedVsUntrained: t } = l;
  return {
    kpis: [
      ["Training Completion", pct(training.completionRate), `${training.completed} of ${training.assigned} assigned`],
      ["Trained At Required Level", pct(t.trained.atRequired), `${plural(t.trained.verified, "verified skill")} with training`],
      ["Untrained At Required Level", pct(t.untrained.atRequired), `${plural(t.untrained.verified, "verified skill")} without training`],
      ["Overdue Training", training.overdue.toLocaleString(), `${training.inProgress} in progress`],
    ],
    bars: [
      ["Completion", training.completionRate, "bg-navy"],
      ["Verification", t.trained.atRequired, "bg-green-lime"],
    ],
    table: {
      headings: ["Learning Asset", "Completions"],
      rows: l.topResources.map((r) => [r.title, r.completions.toLocaleString()]),
      empty: "No library resources completed in this period.",
    },
  };
}

/** Training and whether it led to verified skills, from BCMS (`/insights/learning`). */
export function LiveLearningReport() {
  const [departmentId, setDepartmentId] = useState("");
  const { period, select } = usePeriod();
  const learning = useBcms<InsightsLearning>(`/insights/learning${query({ departmentId: departmentId || undefined, from: period.from, to: period.to })}`);
  const l = learning.data;
  const actions = (
    <>
      <DepartmentSelect value={departmentId} onChange={setDepartmentId} />
      {select}
    </>
  );

  if (!l) {
    return (
      <div className="mx-auto max-w-6xl space-y-8">
        <PageHeader title="Learning Effectiveness & ROI" actions={actions} />
        <Waiting resources={[learning]} />
      </div>
    );
  }
  const report = learningReport(l);
  return (
    <LearningReportScreen
      report={report}
      actions={actions}
      onDownload={() => {
        downloadText("learning-roi.txt", [
          `Period: ${periodLabel(l.period)}`,
          ...report.kpis.map(([label, value, note]) => `${label}: ${value} (${note})`),
          ...l.bySkill.map((s) => `${s.name}: ${s.trainingCompleted} completed; at required level ${pct(s.trained.atRequired)} with training, ${pct(s.untrained.atRequired)} without`),
          ...l.topResources.map((r) => `${r.title}: ${r.completions} completions`),
        ]);
        toast.success("ROI analysis downloaded");
      }}
    />
  );
}
