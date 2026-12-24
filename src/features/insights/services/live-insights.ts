/** BCMS's organisation insights (`/insights/*`, needs `reports.view` and the Reports feature). */

export type Health = "healthy" | "needs_attention" | "at_risk" | "no_data";

export type InsightsOverview = {
  period: { from: string; to: string };
  capabilityScore: number | null;
  people: number;
  skillsRequired: number;
  skillsVerified: number;
  coverage: number | null;
  atOrAboveRequired: number | null;
  assessmentCompletion: { total: number; submitted: number; released: number; rate: number | null };
  trend: { month: string; label: string; verifications: number; averageVerifiedLevel: number | null; assessmentsSubmitted: number; trainingCompleted: number }[];
  departments: {
    id: string;
    name: string;
    shortName: string;
    people: number;
    capabilityScore: number | null;
    health: Health;
    coverage: number | null;
    skillsBelowRequired: number;
    assessmentCompletion: number | null;
  }[];
};

export type InsightsGap = {
  skillKey: string;
  name: string;
  category: string | null;
  people: number;
  assessed: number;
  belowRequired: number;
  notAssessed: number;
  averageRequired: number | null;
  averageVerified: number | null;
  averageGap: number;
};

export type InsightsGaps = {
  period: { from: string; to: string };
  largestGaps: InsightsGap[];
  distribution: Record<"verified" | "selfAssessed" | "required", { level: number; count: number }[]>;
  byCategory: { category: string; assessed: number; belowRequired: number; averageGap: number | null }[];
};

type Compare = { people: number; verified: number; atRequired: number | null };

export type InsightsLearning = {
  period: { from: string; to: string };
  training: { assigned: number; completed: number; inProgress: number; overdue: number; completionRate: number | null };
  trainedVsUntrained: { trained: Compare; untrained: Compare };
  bySkill: { skillKey: string; name: string; trainingCompleted: number; trained: Compare; untrained: Compare }[];
  topResources: { id: string; title: string; completions: number }[];
};

/** `GET /insights/cycles`: the latest completed cycles with released results, oldest first. */
export type InsightsCycles = {
  cycles: {
    id: string;
    name: string;
    endsOn: string | null;
    people: number;
    capabilityScore: number | null;
    /** Some people's required levels differ from their previous assessment. */
    requirementsChanged: boolean;
    changedRequirements: number;
    departments: { id: string; name: string; shortName: string; parentId: string | null; level: number; people: number; capabilityScore: number | null }[];
  }[];
  /** Each person's latest two released assessments. */
  improvements: {
    compared: number;
    gapsClosed: number;
    list: {
      employee: { id: string; name: string };
      skill: { skillKey: string; name: string };
      from: number;
      to: number;
      requiredLevel: number;
      fromCycle: string;
      toCycle: string;
    }[];
  };
};

/** The periods offered: the last 12 months (BCMS's default), this year and last year. */
export type PeriodChoice = { id: string; name: string; from?: string; to?: string };

export function periodChoices(now: Date): PeriodChoice[] {
  const year = now.getUTCFullYear();
  return [
    { id: "12m", name: "Last 12 months" },
    { id: String(year), name: String(year), from: `${year}-01-01`, to: now.toISOString().slice(0, 10) },
    { id: String(year - 1), name: String(year - 1), from: `${year - 1}-01-01`, to: `${year - 1}-12-31` },
  ];
}

/** Share of verified skill results below the required level, from the share at or above it. */
export const belowRequired = (o: Pick<InsightsOverview, "atOrAboveRequired">) => (o.atOrAboveRequired === null ? null : 100 - o.atOrAboveRequired);

/** Two levels or more on average is critical; anything less is moderate. */
export const gapPriority = (g: Pick<InsightsGap, "averageGap">): "critical" | "moderate" => (g.averageGap >= 2 ? "critical" : "moderate");

/** Share of the people assessed in a skill who are at their required level. */
export const metPct = (g: Pick<InsightsGap, "assessed" | "belowRequired">) => (g.assessed ? Math.round((100 * (g.assessed - g.belowRequired)) / g.assessed) : 0);

const CATEGORY: Record<string, string> = { technical: "Technical", behavioural: "Behavioural", knowledge: "Knowledge" };
export const categoryLabel = (category: string | null) => (category ? (CATEGORY[category] ?? category) : "Uncategorised");

/** "1 Jan 2026 – 21 Dec 2026". */
export function periodLabel(p: { from: string; to: string }): string {
  const f = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return `${f.format(new Date(`${p.from}T00:00:00Z`))} – ${f.format(new Date(`${p.to}T00:00:00Z`))}`;
}
