import type { Assessment, AssessmentItem } from "@/lib/bcms-client/types";

/** What each person may do with an assessment, as BCMS enforces it. Only decides what to show. */

/** The employee can still rate themselves: the cycle is open, nothing is submitted and the deadline has not passed. */
export function selfAssessmentOpen(a: Assessment, today: string): boolean {
  return a.viewer.isEmployee && a.cycle.status === "active" && !a.submittedAt && (!a.deadline || today <= a.deadline);
}

const openDisagreement = (item: AssessmentItem) => Boolean(item.disagreement && !item.disagreement.outcome);

/** Skills the employee can add evidence to now: while rating, when the reviewer asks for more, or during a disagreement. */
export function evidenceItems(a: Assessment, today: string): AssessmentItem[] {
  if (!a.viewer.isEmployee) return [];
  if (selfAssessmentOpen(a, today)) return a.items;
  if (!a.submittedAt) return [];
  return a.items.filter((i) => (a.releasedAt !== null && openDisagreement(i)) || (a.cycle.status === "active" && i.decision?.decision === "more_evidence"));
}

/** The reviewer decides after submission; after release, only a skill whose requested evidence has arrived. */
export function canDecide(a: Assessment, item: AssessmentItem): boolean {
  if (!a.viewer.isReviewer || a.viewer.isEmployee || a.cycle.status !== "active" || !a.submittedAt) return false;
  return !a.releasedAt || (item.decision === null && item.history.at(-1)?.decision === "more_evidence");
}

export const canDecideSecond = (item: AssessmentItem, userId: string) => openDisagreement(item) && item.disagreement?.reviewerUserId === userId;

/** The employee can disagree once with a released level, until the last day given. */
export function canDisagree(a: Assessment, item: AssessmentItem, today: string): boolean {
  return a.viewer.isEmployee && a.releasedAt !== null && !item.disagreement && typeof item.outcome?.level === "number" && (!a.disagreeUntil || today <= a.disagreeUntil);
}

export type DecisionDraft = { decision: "verified" | "more_evidence" | "not_verified"; level: number | null; feedback: string; adjustmentReason: string; nextAction: string };

/** The problems that would make BCMS refuse this decision, by field. */
export function decisionProblems(item: AssessmentItem, draft: DecisionDraft): Partial<Record<keyof DecisionDraft, string>> {
  const problems: Partial<Record<keyof DecisionDraft, string>> = {};
  if (!draft.feedback.trim()) problems.feedback = "Write feedback for the employee";
  if (draft.decision === "more_evidence") return problems;
  if (draft.level === null) problems.level = "Choose the level you saw";
  else if (draft.decision === "verified" && draft.level < item.required) problems.level = `A verified level is ${item.required} or above`;
  else if (draft.decision === "not_verified" && draft.level >= item.required) problems.level = `A not verified level is below ${item.required}`;
  if (draft.decision === "not_verified" && draft.nextAction.trim().length < 5) problems.nextAction = "Describe the next action";
  if (needsReason(item, draft) && draft.adjustmentReason.trim().length < 10) problems.adjustmentReason = "Explain the difference (at least 10 characters)";
  return problems;
}

export function needsReason(item: AssessmentItem, draft: DecisionDraft): boolean {
  const recommended = item.recommendation?.level;
  return draft.decision !== "more_evidence" && typeof recommended === "number" && draft.level !== null && draft.level !== recommended;
}
