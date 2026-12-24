"use client";

import { BcmsProblem } from "@/components/bcms/parts";
import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { gapPriority, type InsightsCycles, type InsightsGaps, type InsightsOverview } from "@/features/insights/services/live-insights";
import { useBcms, useCan } from "@/lib/bcms-client/hooks";

import { trainingStatus, type BcmsTrainingList } from "../services/live-learning";
import { DepartmentChart } from "./department-performance-chart";
import { LdDashboardScreen, type DashboardTile } from "./ld-dashboard-view";

/** BCMS sends at most this many gaps. */
const GAP_LIMIT = 50;
/** Cycles compared in the department chart, as in the sample dashboard. */
const CYCLES = 3;

const CYCLE_NOTE = "Average capability match from released results. Compare cycles only where role profiles and the scale have not changed.";

/** "2026 Cycle 1 and 2026 Cycle 2". */
const names = (list: string[]) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : (list[0] ?? ""));

/**
 * The L&D dashboard from BCMS: capability and gaps from `/insights/overview` and `/insights/gaps`, results
 * per cycle and improvements from `/insights/cycles` (these need `reports.view` and the Reports feature),
 * training from `/training-plan`.
 */
export function LiveLdDashboard() {
  const canReport = useCan("reports.view");
  const overview = useBcms<InsightsOverview>(canReport ? "/insights/overview" : null);
  const gaps = useBcms<InsightsGaps>(canReport ? `/insights/gaps?limit=${GAP_LIMIT}` : null);
  const cycles = useBcms<InsightsCycles>(canReport ? `/insights/cycles?limit=${CYCLES}` : null);
  const training = useBcms<BcmsTrainingList>("/training-plan");
  const all = [overview, gaps, cycles, training];

  // Insights that are off for this person or this organisation leave the rest of the page working.
  const refused = [overview.error, gaps.error, cycles.error].find((e) => e?.status === 403) ?? null;
  const insights = canReport && !refused;
  const failed = [training.error, insights ? (overview.error ?? gaps.error ?? cycles.error) : null].find(Boolean);
  if (failed) return <BcmsProblem error={failed} onRetry={() => all.forEach((r) => r.reload())} />;
  if (!training.data || (insights && (!overview.data || !gaps.data || !cycles.data))) return <LoadingSkeleton variant="table" rows={5} />;

  const unavailable = refused?.message ?? "Your access role does not include organisation insights.";
  const o = insights ? overview.data : null;
  const c = insights ? cycles.data : null;
  const withGap = insights ? (gaps.data?.largestGaps ?? []).filter((g) => g.averageGap > 0) : [];
  const allocated = training.data.training.filter((t) => t.status !== "cancelled");
  const { summary } = training.data;
  const improvements = c?.improvements;

  const tiles: DashboardTile[] = [
    [
      "Average capability match",
      o?.capabilityScore == null ? "—" : `${o.capabilityScore}%`,
      o ? `${o.skillsVerified} of ${o.skillsRequired} required skills verified` : "Needs organisation insights",
    ],
    [
      "Skills with a gap",
      o ? `${withGap.length}${withGap.length === GAP_LIMIT ? "+" : ""}` : "—",
      o ? `${withGap.filter((g) => gapPriority(g) === "critical").length} critical` : "Needs organisation insights",
    ],
    [
      "Gaps closed",
      improvements?.compared ? String(improvements.gapsClosed) : "—",
      improvements ? `${improvements.compared} compared with their last cycle` : "Needs organisation insights",
    ],
    ["Training allocated", String(allocated.length), `${summary.inProgress} in progress, ${summary.completed} completed`],
  ];

  // Top-level departments: their figures include their sub-departments.
  const shown = c?.cycles ?? [];
  const departments = (shown.at(-1)?.departments ?? []).filter((d) => d.parentId === null);
  const changed = shown.filter((cycle) => cycle.requirementsChanged).map((cycle) => cycle.name);
  const chart = (
    <DepartmentChart
      title="Departmental Performance by Cycle"
      description={changed.length ? `${CYCLE_NOTE} Required levels changed for some people in ${names(changed)}.` : CYCLE_NOTE}
      cycles={shown.map((cycle) => cycle.name)}
      rows={departments
        .map((d) => ({
          department: d.shortName,
          values: shown.map((cycle) => cycle.departments.find((x) => x.id === d.id)?.capabilityScore ?? null),
        }))
        .filter((row) => row.values.some((v) => v !== null))}
      empty={c ? "No released results yet." : unavailable}
    />
  );

  return (
    <LdDashboardScreen
      tiles={tiles}
      chart={chart}
      gaps={withGap.map((g) => ({ skill: g.name, affected: `${g.belowRequired} of ${g.assessed} affected`, priority: gapPriority(g) }))}
      gapsEmpty={o ? "No gaps in verified skills." : unavailable}
      improvements={(improvements?.list ?? []).map((i) => ({
        key: `${i.employee.id}-${i.skill.skillKey}`,
        name: i.employee.name,
        text: `${i.skill.name}, Level ${i.from} to ${i.to}`,
      }))}
      improvementsEmpty={c ? "Shown when someone has released results in two cycles." : unavailable}
      allocated={allocated.map((t) => ({
        id: t.id,
        employeeName: t.employee.name,
        skillGap: t.skill?.name ?? "—",
        intervention: t.resource?.title ?? t.title,
        status: trainingStatus(t),
      }))}
    />
  );
}
