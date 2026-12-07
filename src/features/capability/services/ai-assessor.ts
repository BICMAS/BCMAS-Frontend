/**
 * The AI Avatar interview and the BCMS recommendation (Developer Guide §3–6).
 *
 *  - Interview: one approved core question per skill, grounded in the employee's role, then at most one
 *    follow-up per skill that probes what the core answer did not show. The session defaults to 15
 *    minutes (configurable 10–20). Follow-ups stop when the planned time is used. Questions never read
 *    out the rubric.
 *  - Recommendation: the interview answers, the written self-assessment answers and the evidence are
 *    judged against each level's rubric. The self-rating is context, not proof. Inputs are never
 *    averaged: the recommended level is the highest level adequately demonstrated (75% of its
 *    criteria), or none, with a flag, when nothing is. Every recommendation lists its references,
 *    strengths, what is not yet shown, a confidence indicator and any flags for the manager.
 *  - Only the line manager verifies. A recommendation never becomes a verified level by itself.
 *
 * Sample: keyword matching stands in for RAG retrieval and the LLM until the AI service runs these
 * sessions and BCMS stores them.
 */
import { frameworkLevels } from "@/features/skills/services/mock-skills";

import type { AssessmentItem, CriterionResult, InterviewTurn, Recommendation, RecommendationReference, RecommendationSource } from "../types";
import { levelLabel } from "./capability";
import { judgeLevel, judgeLevels, passagesOf, SHOWN, topicOf, type Passage } from "./rubric";

export const AI_AVATAR = { name: "Zara", role: "BICMAS AI Avatar" } as const;
export const MAX_ANSWER = 3000;
export const MAX_WRITTEN = 1500;
export const MIN_ADJUSTMENT_REASON = 10;
export const INTERVIEW_MINUTES = { min: 10, max: 20, default: 15 } as const;
/** Claims at these levels need stronger evidence (flagged when there is no work evidence). */
export const HIGH_CLAIM = 4;
export const ENGINE = { model: "sample-rubric-match", version: "1.0" } as const;

const top = () => Math.max(...frameworkLevels().map((l) => l.rank));

/** The approved core question for a skill. */
export function coreQuestion(item: Pick<AssessmentItem, "name" | "category">, roleTitle: string): string {
  return item.category === "behavioural"
    ? `Tell me about a recent situation at work where ${item.name} really mattered. What did you do, why, and what happened as a result?`
    : `As a ${roleTitle}, tell me about a recent piece of work where you used ${item.name}. What was the situation, what did you do yourself, and what was the outcome?`;
}

/**
 * A follow-up on the part of the required level the core answer did not show, or null when it was
 * shown (or the answer is empty). It names the topic without reading out the rubric.
 */
export function followUpQuestion(item: Pick<AssessmentItem, "skillId" | "required">, answer: string): string | null {
  if (!answer.trim()) return null;
  const { results, coverage } = judgeLevel(item.skillId, item.required, passagesOf({ source: "interview", label: "Interview" }, answer));
  if (coverage >= SHOWN) return null;
  const gap = results.find((r) => r.judgement === "not_evidenced") ?? results.find((r) => r.judgement === "partial");
  const topic = gap ? topicOf(gap.criterion) : "";
  return topic
    ? `Thank you. Can you tell me more about how you handled ${topic}? What did you decide yourself, why, and what was the result?`
    : "Thank you. What decisions did you make yourself in that work, and how did you know it had worked?";
}

export type RecommendationInput = {
  turns: InterviewTurn[];
  profileVersion: string;
  plannedMinutes: number | null;
  at?: string;
};

function sourcesOf(item: AssessmentItem, turns: InterviewTurn[]): Passage[] {
  const interview = turns
    .filter((t) => t.skillId === item.skillId && t.answer.trim())
    .flatMap((t) => passagesOf({ source: "interview", label: t.kind === "core" ? "Interview: core question" : "Interview: follow-up" }, t.answer));
  const written = item.written?.trim() ? passagesOf({ source: "written", label: "Written answer" }, item.written) : [];
  // The description says what the evidence shows; the title only labels it.
  const evidence = item.evidence.flatMap((e) =>
    passagesOf({ source: "evidence", label: `Evidence: ${e.title}`, evidenceId: e.id, learningOnly: e.kind === "certificate" }, e.notes),
  );
  return [...interview, ...written, ...evidence];
}

const SOURCE_NAME: Record<RecommendationSource, string> = { interview: "the interview", written: "the written answer", evidence: "the evidence" };

function list(words: string[]) {
  return words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/** The BCMS recommendation for one skill. */
export function recommendSkill(item: AssessmentItem, input: RecommendationInput): Recommendation {
  const found = sourcesOf(item, input.turns);
  const levels = frameworkLevels()
    .map((l) => l.rank)
    .sort((a, b) => a - b);
  const judged = judgeLevels(item.skillId, levels, found);
  const shown = judged.filter((j) => j.coverage >= SHOWN).map((j) => j.level);
  const level = shown.length ? Math.max(...shown) : null;
  const at = (l: number) => judged.find((j) => j.level === l)!;

  const criteria: CriterionResult[] = judged.flatMap((j) =>
    j.results.map((r) => ({ id: r.criterion.id, level: j.level, text: r.criterion.text, judgement: r.judgement, reference: r.reference })),
  );
  const references: RecommendationReference[] = [];
  for (const c of criteria) {
    if (c.reference && !references.some((r) => r.quote === c.reference!.quote)) references.push(c.reference);
  }

  // Strengths: what is shown at the recommended level (or anywhere, when there is no level).
  const strengths = [
    ...new Set(criteria.filter((c) => c.judgement === "met" && (level === null || c.level === level)).map((c) => c.text)),
  ].slice(0, 4);
  // What is missing for the required level, or for the next level once it is met.
  const target = level === null || level < item.required ? item.required : level < top() ? level + 1 : null;
  const missing = target === null ? [] : at(target).results.filter((r) => r.judgement !== "met");
  const notYetDemonstrated = missing.map((r) => `${levelLabel(target)}: ${r.criterion.text}`);

  const answered = input.turns.some((t) => t.skillId === item.skillId && t.answer.trim());
  const work = item.evidence.filter((e) => e.kind !== "certificate");
  const flags: string[] = [];
  if (level === null) flags.push("Not enough information to recommend a level. The manager decides.");
  if (!answered) flags.push("This skill was not covered in the AI interview.");
  if (item.self !== null && level !== null && Math.abs(item.self - level) >= 2) {
    flags.push(`The self-rating (${levelLabel(item.self)}) differs from the recommendation by ${Math.abs(item.self - level)} levels.`);
  }
  if (item.self !== null && item.self >= HIGH_CLAIM && !work.length) flags.push(`${levelLabel(item.self)} claimed without work evidence.`);
  if (item.evidence.length && !work.length && item.evidence.some((e) => e.kind === "certificate")) {
    flags.push("Only a certificate: it shows learning, not workplace proficiency.");
  }

  const furtherInformation = [
    ...missing.slice(0, 2).map((r) => `An example that shows: "${r.criterion.text}"`),
    ...(item.self !== null && item.self >= HIGH_CLAIM && !work.length ? [`Work evidence for the ${levelLabel(item.self)} claim.`] : []),
  ];

  const supporting = level === null ? [] : at(level).results.filter((r) => r.judgement === "met" && r.reference);
  const sources = [...new Set(supporting.map((r) => r.reference!.source))];
  const coverage = level === null ? 0 : at(level).coverage;
  const conflict = flags.some((f) => f.includes("differs") || f.includes("not covered") || f.includes("Not enough"));
  const confidence: Recommendation["confidence"] =
    level === null || conflict ? "low" : coverage >= 0.9 && sources.length >= 2 && !flags.length ? "high" : "medium";

  let rationale: string;
  if (level === null) {
    rationale =
      "The interview, written answer and evidence do not adequately demonstrate any level's description (75% of its criteria), so no level is recommended.";
  } else {
    const relation =
      level >= item.required
        ? `This meets the required ${levelLabel(item.required)}.`
        : `This is below the required ${levelLabel(item.required)}: ${missing.length} of its ${at(item.required).results.length} criteria are not yet shown.`;
    rationale = `${levelLabel(level)} is the highest level adequately demonstrated: ${Math.round(coverage * 100)}% of its criteria are supported by ${
      list(sources.map((s) => SOURCE_NAME[s])) || "the answers"
    }. ${relation}`;
  }
  rationale += " The self-rating is context, not proof, and the inputs are not averaged.";

  return {
    level,
    rationale,
    coverage: judged.map((j) => ({ level: j.level, percent: Math.round(j.coverage * 100) })),
    criteria,
    references,
    strengths,
    notYetDemonstrated,
    confidence,
    flags,
    furtherInformation,
    engine: {
      ...ENGINE,
      configVersion: input.plannedMinutes ? `interview-${input.plannedMinutes}min/core-v1` : "no-interview",
      rubricVersion: `${item.skillId}@profile ${input.profileVersion}`,
    },
    generatedAt: input.at ?? new Date().toISOString(),
  };
}
