/**
 * Part 2 of the employee capability assessment: the AI capability assessment (Assessment Module FRD).
 *
 *  - Plan: every skill in the approved role profile gets the same short scenario interview, written
 *    from the skill's level descriptions. The avatar assessor asks it; the employee answers by voice
 *    or by typing (typing is always available, as the FRD's accommodation).
 *  - Scoring (FRD §7 and ai-service talent scoring): each level's description is its rubric.
 *    coverage(L) = (met + ½·partial) / criteria(L); the recommended level is the highest level with
 *    at least 75% coverage; without one there is no score. Quotes come word for word from the answers.
 *  - Review: the HRBP confirms or overrides every recommended score. The line manager then verifies,
 *    seeing the self-rating, the evidence and the confirmed AI score separately. Nothing here makes an
 *    employment decision.
 *
 * Sample: keyword matching in the browser stands in for the model until the AI service scores these
 * sessions (talent.recommend_scores) and BCMS stores them.
 */
import { frameworkLevels } from "@/features/skills/services/mock-skills";

import type { AiCriterionResult, AiRecommendation, AssessmentItem } from "../types";
import { levelDescription, levelLabel } from "./capability";
import { judgeAnswers, SHOWN } from "./evidence-assist";

export const AI_ASSESSOR = { name: "Zara", role: "AI capability assessor" } as const;
export const MAX_AI_ANSWER = 3000;
export const MIN_OVERRIDE_REASON = 10;

/** The assessment plan for one skill: a scenario, a real example, and a stretch question. */
export function assessmentQuestions(item: Pick<AssessmentItem, "skillId" | "name" | "required">): string[] {
  const top = Math.max(...frameworkLevels().map((l) => l.rank));
  const next = Math.min(top, item.required + 1);
  return [
    `Let's start with ${item.name}. Imagine you are given a new piece of work that needs ${levelLabel(item.required)}: "${levelDescription(item.skillId, item.required)}" How would you approach it, step by step?`,
    `Tell me about a real time in the last 12 months when you used ${item.name}. What was the situation, what exactly did you do, and what happened?`,
    next > item.required
      ? `At the next level, ${item.name} looks like this: "${levelDescription(item.skillId, next)}" Have you done anything like that? If so, describe it; if not, how would you go about it?`
      : `What is the most complex ${item.name} work you have led, and how did you make sure it succeeded?`,
  ];
}

/** The recommended score for one skill from the employee's answers. */
export function recommendScore(item: Pick<AssessmentItem, "skillId" | "required">, answers: string[], at = new Date().toISOString()): AiRecommendation {
  const levels = frameworkLevels().map((l) => l.rank).sort((a, b) => a - b);
  const judged = levels.map((level) => ({ level, ...judgeAnswers(item.skillId, level, answers.filter((a) => a.trim())) }));
  const shown = judged.filter((j) => j.coverage >= SHOWN).map((j) => j.level);
  const level = shown.length ? Math.max(...shown) : null;
  const criteria: AiCriterionResult[] = judged.flatMap((j) =>
    j.results.map((r) => ({ id: r.criterion.id, level: j.level, text: r.criterion.text, judgement: r.judgement, quote: r.quote?.text ?? null })),
  );
  const rationale =
    level === null
      ? "The answers do not cover any level's description clearly enough (75%) to recommend a score. The HRBP decides."
      : `${levelLabel(level)} is the highest level whose description the answers cover (75% or more)${
          level < item.required ? `, below the required ${levelLabel(item.required)}` : level > item.required ? `, above the required ${levelLabel(item.required)}` : ", the required level"
        }.`;
  return {
    level,
    coverage: judged.map((j) => ({ level: j.level, percent: Math.round(j.coverage * 100) })),
    criteria,
    rationale,
    scoredAt: at,
  };
}
