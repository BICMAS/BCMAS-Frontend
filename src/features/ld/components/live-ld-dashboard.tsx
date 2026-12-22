"use client";

import { BcmsProblem } from "@/components/bcms/parts";
import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { gapPriority, type InsightsGaps, type InsightsOverview } from "@/features/insights/services/live-insights";
import { useBcms, useCan } from "@/lib/bcms-client/hooks";

import { trainingStatus, type BcmsTrainingList } from "../services/live-learning";
import { DepartmentChart } from "./department-performance-chart";
import { LdDashboardScreen, type DashboardTile } from "./ld-dashboard-view";

/** BCMS sends at most this many gaps. */
const GAP_LIMIT = 50;

/**
 * The L&D dashboard from BCMS: capability and gaps from `/insights/overview` and `/insights/gaps`
 * (these need `reports.view` and the Reports feature), training from `/training-plan`.
 * BCMS keeps capability as it is now, not per cycle, so improvements between cycles are not shown.
 */
export function LiveLdDashboard() {
  const canReport = useCan("reports.view");
  const overview = useBcms<InsightsOverview>(canReport ? "/insights/overview" : null);
  const gaps = useBcms<InsightsGaps>(canReport ? `/insights/gaps?limit=${GAP_LIMIT}` : null);
  const training = useBcms<BcmsTrainingList>("/training-plan");

  // Insights that are off for this person or this organisation leave the rest of the page working.
  const refused = [overview.error, gaps.error].find((e) => e?.status === 403) ?? null;
  const insights = canReport && !refused;
  const failed = [training.error, insights ? (overview.error ?? gaps.error) : null].find(Boolean);
  if (failed) return <BcmsProblem error={failed} onRetry={() => [overview, gaps, training].forEach((r) => r.reload())} />;
  if (!training.data || (insights && (!overview.data || !gaps.data))) return <LoadingSkeleton variant="table" rows={5} />;

  const unavailable = refused?.message ?? "Your access role does not include organisation insights.";
  const o = insights ? overview.data : null;
  const withGap = insights ? (gaps.data?.largestGaps ?? []).filter((g) => g.averageGap > 0) : [];
  const allocated = training.data.training.filter((t) => t.status !== "cancelled");
  const { summary } = training.data;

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
    ["Training completed", String(summary.completed), `${summary.overdue} overdue`],
    ["Training allocated", String(allocated.length), `${summary.inProgress} in progress`],
  ];

  const departments = (o?.departments ?? []).filter((d) => d.people > 0);
  const chart = (
    <DepartmentChart
      title="Departmental Performance"
      description="Average capability match per department now, from verified skills."
      cycles={["Now"]}
      rows={departments.map((d) => ({ department: d.shortName, values: [d.capabilityScore] }))}
      empty={o ? "No verified skills yet." : unavailable}
    />
  );

  return (
    <LdDashboardScreen
      tiles={tiles}
      chart={chart}
      gaps={withGap.map((g) => ({ skill: g.name, affected: `${g.belowRequired} of ${g.assessed} affected`, priority: gapPriority(g) }))}
      gapsEmpty={o ? "No gaps in verified skills." : unavailable}
      improvements={[]}
      improvementsEmpty="BCMS does not compare results between cycles yet."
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
