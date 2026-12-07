/**
 * Rubric matching for the BCMS recommendation (sample).
 *
 * Rules, following talent scoring (ai-service/src/cfp_ai/agents/talent/scoring.py):
 *  - a level's criteria are the skill's description of that level, split into statements;
 *  - a reference must be quoted word for word from an input; no quote without a match;
 *  - a certificate shows learning, not workplace proficiency, so it can make a criterion "partial" at most;
 *  - coverage(L) = (met + ½·partial) / criteria(L); a level is shown at 75% or more.
 *
 * Sample: keyword matching in the browser stands in for RAG retrieval and the LLM until the AI service
 * scores these sessions. It reads interview answers, written answers and evidence descriptions, never
 * the attached files.
 */
import type { CriterionJudgement, RecommendationReference, RecommendationSource } from "../types";
import { levelDescription } from "./capability";

export const SHOWN = 0.75;
const MAX_QUOTE = 240;

export type Criterion = { id: string; level: number; text: string };

/** A piece of text the employee gave, and where it came from. */
export type Passage = { source: RecommendationSource; label: string; text: string; evidenceId?: string; learningOnly?: boolean };

export type Judged = { criterion: Criterion; judgement: CriterionJudgement; reference: RecommendationReference | null };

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

export function keywords(text: string): string[] {
  const words = text.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 4 && !STOP.has(w));
  return [...new Set(words.map(stem))];
}

export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?;])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** The statements that describe a level for this skill. */
export function criteriaFor(skillId: string, level: number): Criterion[] {
  return sentences(levelDescription(skillId, level)).map((text, i) => ({ id: `${skillId}-L${level}-${i + 1}`, level, text }));
}

/** Splits an input into sentences, each kept with its source. */
export function passagesOf(source: Omit<Passage, "text">, text: string): Passage[] {
  return sentences(text).map((t) => ({ ...source, text: t }));
}

const quoteOf = (text: string) => (text.length <= MAX_QUOTE ? text : `${text.slice(0, MAX_QUOTE - 1).trimEnd()}…`);

function judge(criterion: Criterion, found: Passage[]): Judged {
  const wanted = keywords(criterion.text);
  let best: { passage: Passage; strength: number } | null = null;
  for (const passage of found) {
    const have = new Set(keywords(passage.text));
    const hits = wanted.filter((w) => have.has(w)).length;
    if (!hits) continue;
    // Workplace application wins a tie over learning.
    const strength = hits / wanted.length + (passage.learningOnly ? 0 : 0.001);
    if (!best || strength > best.strength) best = { passage, strength };
  }
  if (!best) return { criterion, judgement: "not_evidenced", reference: null };
  const met = best.strength >= 0.5 && !best.passage.learningOnly;
  const { source, label, evidenceId } = best.passage;
  return {
    criterion,
    judgement: met ? "met" : "partial",
    reference: { source, label, quote: quoteOf(best.passage.text), ...(evidenceId ? { evidenceId } : {}) },
  };
}

/** How well a passage matches a level: its best keyword overlap with any of the level's criteria. */
function fit(passage: Passage, criteria: Criterion[]) {
  const have = new Set(keywords(passage.text));
  return Math.max(0, ...criteria.map((c) => {
    const wanted = keywords(c.text);
    return wanted.length ? wanted.filter((w) => have.has(w)).length / wanted.length : 0;
  }));
}

/**
 * Judges every level at once. Level descriptions share words, so each passage counts for the level it
 * matches best (the lower one on a tie) and the levels below it, never above: describing Level 4 work
 * does not show Level 5.
 */
export function judgeLevels(skillId: string, levels: number[], found: Passage[]) {
  const sorted = [...levels].sort((a, b) => a - b);
  const criteria = new Map(sorted.map((l) => [l, criteriaFor(skillId, l)]));
  const home = new Map<Passage, number>();
  for (const passage of found) {
    let best = { level: -1, score: 0 };
    for (const l of sorted) {
      const score = fit(passage, criteria.get(l)!);
      if (score > best.score) best = { level: l, score };
    }
    if (best.level >= 0) home.set(passage, best.level);
  }
  return sorted.map((level) => {
    const usable = found.filter((p) => (home.get(p) ?? -1) >= level);
    const results = criteria.get(level)!.map((c) => judge(c, usable));
    const coverage = results.length
      ? results.reduce((sum, r) => sum + (r.judgement === "met" ? 1 : r.judgement === "partial" ? 0.5 : 0), 0) / results.length
      : 0;
    return { level, results, coverage };
  });
}

export function judgeLevel(skillId: string, level: number, found: Passage[]) {
  const results = criteriaFor(skillId, level).map((c) => judge(c, found));
  const coverage = results.length
    ? results.reduce((sum, r) => sum + (r.judgement === "met" ? 1 : r.judgement === "partial" ? 0.5 : 0), 0) / results.length
    : 0;
  return { results, coverage };
}

/** A few words from a criterion, so a follow-up can probe it without reading out the rubric. */
export function topicOf(criterion: Criterion, count = 3): string {
  const words = criterion.text
    .toLowerCase()
    .split(/[^a-z-]+/)
    .filter((w) => w.length >= 5 && !STOP.has(w));
  return [...new Set(words)].slice(0, count).join(", ");
}
