/**
 * AI help for capability assessments (sample).
 *
 * 1. Evidence suggestions for reviewers. The shape follows the AI service's T5
 *    `talent.analyze_evidence` (POST /v1/talent/evidence/{evidence_id}/analysis): criteria supported,
 *    each with a verbatim quote, and criteria missing, each with a question to ask. The rules follow
 *    talent scoring (ai-service/src/cfp_ai/agents/talent/scoring.py):
 *      - criteria are the skill's description of a level, split into statements;
 *      - a quote must come word for word from the evidence; there is no quote without a match;
 *      - coverage(L) = (met + ½·partial) / criteria(L); a level is shown at 75% or more;
 *      - the suggestion is advisory. The reviewer decides and writes the feedback.
 * 2. Judging the AI capability assessment's answers against each level (see ai-assessor.ts).
 *
 * Sample: keyword matching in the browser stands in for the model until the AI service implements T5
 * and BCMS stores capability evidence (BE-070, BE-071). It reads evidence titles and notes, never
 * the attached files.
 */
import { frameworkLevels } from "@/features/skills/services/mock-skills";

import type { AssessmentItem, CapabilityEvidence, VerificationDecision } from "../types";
import { levelDescription, levelLabel } from "./capability";
import { hasRecentWorkEvidence } from "./scoring";

export const SHOWN = 0.75;
const PARTLY = 0.25;
const MAX_QUOTE = 240;

export const SUGGESTION_DISCLAIMER =
  "A suggestion from the evidence text only: it does not open attached files. You decide, and your feedback goes to the employee.";

export type Criterion = { id: string; level: number; text: string };

export type Judgement = "met" | "partial" | "not_evidenced";

export type CriterionResult = {
  criterion: Criterion;
  judgement: Judgement;
  quote: { evidenceId: string; evidenceTitle: string; text: string } | null;
  /** What to ask the employee when the criterion is not fully supported. */
  question: string | null;
};

export type EvidenceSuggestion = {
  skillId: string;
  targetLevel: number;
  /** The required level's criteria. */
  criteria: CriterionResult[];
  coverage: number;
  suggestion: { decision: VerificationDecision; level: number | null };
  reason: string;
  summary: string;
  /** A starting point for the reviewer's feedback; they edit it. */
  draftFeedback: string;
  basedOn: { evidence: number };
  disclaimer: string;
};

/* ── text matching ─────────────────────────────────────────────────────── */

const STOP = new Set(
  "about above across after again also among and any are been being both but can could does doing done each from have having into its more most must not only other over same should some such than that the their them then there these they this those through under until very were what when where which while will with within would your".split(
    " ",
  ),
);

function stem(word: string) {
  for (const end of ["ing", "ed", "es", "s"]) {
    if (word.length > end.length + 3 && word.endsWith(end)) return word.slice(0, -end.length);
  }
  return word;
}

function keywords(text: string): string[] {
  const words = text.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 4 && !STOP.has(w));
  return [...new Set(words.map(stem))];
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?;])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** The statements that describe a level for this skill. */
export function criteriaFor(skillId: string, level: number): Criterion[] {
  return sentences(levelDescription(skillId, level)).map((text, i) => ({ id: `${skillId}-L${level}-${i + 1}`, level, text }));
}

type Passage = { evidence: CapabilityEvidence; text: string };

function passages(evidence: CapabilityEvidence[]): Passage[] {
  return evidence.flatMap((e) => [e.title, ...sentences(e.notes)].filter(Boolean).map((text) => ({ evidence: e, text })));
}

function quoteOf(text: string) {
  return text.length <= MAX_QUOTE ? text : `${text.slice(0, MAX_QUOTE - 1).trimEnd()}…`;
}

export function questionFor(criterion: Criterion) {
  return `Can you give a recent example that shows this: "${criterion.text}" What did you do, and what was the result?`;
}

function judge(criterion: Criterion, found: Passage[]): CriterionResult {
  const wanted = keywords(criterion.text);
  let best: { passage: Passage; strength: number } | null = null;
  for (const passage of found) {
    const have = new Set(keywords(passage.text));
    const hits = wanted.filter((w) => have.has(w)).length;
    if (!hits) continue;
    const strength = hits / wanted.length;
    if (!best || strength > best.strength) best = { passage, strength };
  }
  if (!best) return { criterion, judgement: "not_evidenced", quote: null, question: questionFor(criterion) };
  const met = best.strength >= 0.5;
  return {
    criterion,
    judgement: met ? "met" : "partial",
    quote: {
      evidenceId: best.passage.evidence.id,
      evidenceTitle: best.passage.evidence.title,
      text: quoteOf(best.passage.text),
    },
    question: met ? null : questionFor(criterion),
  };
}

function judgeLevel(skillId: string, level: number, found: Passage[]) {
  const results = criteriaFor(skillId, level).map((c) => judge(c, found));
  const coverage = results.length
    ? results.reduce((sum, r) => sum + (r.judgement === "met" ? 1 : r.judgement === "partial" ? 0.5 : 0), 0) / results.length
    : 0;
  return { results, coverage };
}

/** Judges answers given during the AI capability assessment against one level's criteria. */
export function judgeAnswers(skillId: string, level: number, answers: string[]) {
  const source: CapabilityEvidence = { id: "answers", title: "Assessment answers", fileNames: [], notes: "", workDate: "", addedAt: "" };
  const found = answers.flatMap((answer) => sentences(answer).map((text): Passage => ({ evidence: source, text })));
  return judgeLevel(skillId, level, found);
}

/* ── reviewer suggestion ───────────────────────────────────────────────── */

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function suggestDecision(item: AssessmentItem): EvidenceSuggestion {
  const found = passages(item.evidence);
  const target = judgeLevel(item.skillId, item.required, found);
  const top = Math.max(...frameworkLevels().map((l) => l.rank));
  const canVerify = hasRecentWorkEvidence(item);
  const missing = target.results.filter((r) => r.judgement !== "met");
  const met = target.results.length - missing.length;
  const partial = missing.filter((r) => r.judgement === "partial").length;

  let suggestion: EvidenceSuggestion["suggestion"];
  let reason: string;
  if (!item.evidence.length) {
    suggestion = { decision: "more_evidence", level: null };
    reason = "No evidence has been added for this skill.";
  } else if (target.coverage >= SHOWN && canVerify) {
    let level = item.required;
    while (level < top && judgeLevel(item.skillId, level + 1, found).coverage >= SHOWN) level += 1;
    suggestion = { decision: "verified", level };
    reason =
      level > item.required
        ? `The evidence covers the required level and also the ${levelLabel(level)} description.`
        : "The evidence covers the required level's description.";
  } else if (target.coverage >= SHOWN) {
    suggestion = { decision: "more_evidence", level: null };
    reason = "The evidence describes the required level, but none of it is from the last 12 months. Ask for a recent example.";
  } else {
    let lower: number | null = null;
    for (let l = item.required - 1; l >= 1 && lower === null; l -= 1) {
      if (judgeLevel(item.skillId, l, found).coverage >= SHOWN) lower = l;
    }
    if (target.coverage < PARTLY && lower !== null) {
      suggestion = { decision: "not_verified", level: lower };
      reason = `The evidence matches ${levelLabel(lower)}, but not the required level.`;
    } else {
      suggestion = { decision: "more_evidence", level: null };
      reason = target.coverage > 0 ? "The evidence partly covers the required level." : "The evidence does not yet address the required level.";
    }
  }

  const required = `"${levelDescription(item.skillId, item.required)}"`;
  const strongest = target.results.find((r) => r.quote)?.quote;
  let draftFeedback: string;
  if (suggestion.decision === "verified") {
    draftFeedback = `Your evidence shows the ${levelLabel(suggestion.level)} standard${strongest ? `, for example: "${strongest.text}"` : ""}.`;
    if (suggestion.level! < top) draftFeedback += ` To grow further, work towards: "${levelDescription(item.skillId, suggestion.level! + 1)}"`;
  } else if (suggestion.decision === "not_verified") {
    draftFeedback = `Your evidence shows ${levelLabel(suggestion.level)}. To reach ${levelLabel(item.required)}, show work where you meet: ${required}`;
  } else {
    draftFeedback = `Thank you for your evidence. To show ${levelLabel(item.required)} (${required}), please add a recent piece of work that shows it.`;
    const asks = missing.map((r) => r.question).filter(Boolean);
    if (asks.length) draftFeedback += ` ${asks[0]}`;
  }

  return {
    skillId: item.skillId,
    targetLevel: item.required,
    criteria: target.results,
    coverage: target.coverage,
    suggestion,
    reason,
    summary: `${met} of ${target.results.length} ${target.results.length === 1 ? "criterion" : "criteria"} for ${levelLabel(item.required)} supported${partial ? `, ${partial} partly` : ""}. Based on ${plural(item.evidence.length, "piece")} of evidence.`,
    draftFeedback,
    basedOn: { evidence: item.evidence.length },
    disclaimer: SUGGESTION_DISCLAIMER,
  };
}
