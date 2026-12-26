import { day } from "@/components/bcms/parts";

import type { TimelineEvent } from "../data/portal";

/** A development goal, as `GET /me/goals` and `GET /me/goals/:id` return it. */
export type BcmsGoal = {
  id: string;
  title: string;
  description: string;
  skill: { skillKey: string; name: string } | null;
  targetLevel: number | null;
  dueDate: string | null;
  overdue: boolean;
  status: "active" | "completed" | "cancelled";
  progress: number;
  progressNote: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  evidenceCount: number;
  currentLevel?: { selfAssessed: number | null; verified: number | null } | null;
  /** Only on `GET /me/goals/:id`. */
  evidence?: BcmsEvidence[];
};

export type BcmsGoalList = {
  goals: BcmsGoal[];
  summary: { active: number; completed: number; averageProgress: number | null };
};

export type BcmsEvidence = {
  id: string;
  title: string;
  kind: "work" | "certificate" | "explanation";
  notes: string;
  workDate: string | null;
  goal: { id: string; title: string } | null;
  skill: { skillKey: string; name: string } | null;
  files: { id: string; fileName: string; mimeType: string; size: number; url: string }[];
  /** The line manager's review (null: not reviewed yet). */
  review?: { status: "accepted" | "needs_more"; note: string | null; reviewer: { id: string | null; name: string | null } | null; at: string } | null;
  createdAt: string;
};

export type BcmsTimelineEvent = {
  type: "skill_verified" | "goal_completed" | "evidence_added" | "assessment_submitted" | "results_released" | string;
  at: string;
  title: string;
  skill?: { skillKey: string; name: string };
  level?: number;
  goalId?: string;
  evidenceId?: string;
  assessmentId?: string;
};

/** What a goal card shows: its skill, or that it is a general goal. */
export const goalKind = (g: Pick<BcmsGoal, "skill">) => g.skill?.name ?? "Development goal";

/** The level BCMS last recorded for the goal's skill: verified, else self-assessed. */
export const goalCurrentLevel = (g: Pick<BcmsGoal, "currentLevel">) => g.currentLevel?.verified ?? g.currentLevel?.selfAssessed ?? null;

export function goalDueLabel(g: Pick<BcmsGoal, "status" | "dueDate" | "overdue">): string {
  if (g.status === "completed") return "Completed";
  if (g.status === "cancelled") return "Cancelled";
  if (!g.dueDate) return "No due date";
  return g.overdue ? `Overdue since ${day(g.dueDate)}` : `Due ${day(g.dueDate)}`;
}

/** What a piece of evidence supports: its goal, its skill, or nothing yet. */
export const evidenceLinkedTo = (e: Pick<BcmsEvidence, "goal" | "skill">) => e.goal?.title ?? e.skill?.name ?? "Not linked";

const DETAIL: Record<string, string> = {
  skill_verified: "Skill verified",
  goal_completed: "Development goal completed",
  evidence_added: "Evidence added to your locker",
  assessment_submitted: "Capability assessment",
  results_released: "Capability assessment results",
};

function eventHref(e: BcmsTimelineEvent): string | undefined {
  if (e.type === "goal_completed" && e.goalId) return `/me/growth/${e.goalId}`;
  if (e.type === "results_released" && e.assessmentId) return `/me/assessments/${e.assessmentId}/results`;
  if (e.type === "assessment_submitted" && e.assessmentId) return `/me/assessments/${e.assessmentId}/start`;
  if (e.type === "skill_verified") return "/me/skills";
  return undefined;
}

/** BCMS's timeline, newest first, in the shape the Growth Journey shows. The newest is marked. */
export function timelineFromBcms(events: BcmsTimelineEvent[]): TimelineEvent[] {
  return events.map((e, i) => {
    const href = eventHref(e);
    return {
      id: `${e.type}-${e.goalId ?? e.evidenceId ?? e.assessmentId ?? e.skill?.skillKey ?? ""}-${e.at}`,
      when: day(e.at),
      title: e.title,
      detail: DETAIL[e.type] ?? "",
      ...(i === 0 ? { active: true } : {}),
      ...(href ? { href } : {}),
    };
  });
}

/** Skills verified this calendar year, newest first, for the Growth Hub's Capability Gains. */
export function gainsThisYear(events: BcmsTimelineEvent[], now: Date): { name: string; level: number }[] {
  const year = now.getUTCFullYear();
  const seen = new Set<string>();
  const gains: { name: string; level: number }[] = [];
  for (const e of events) {
    if (e.type !== "skill_verified" || !e.skill || e.level == null) continue;
    if (new Date(e.at).getUTCFullYear() !== year || seen.has(e.skill.skillKey)) continue;
    seen.add(e.skill.skillKey);
    gains.push({ name: e.skill.name, level: e.level });
  }
  return gains;
}
