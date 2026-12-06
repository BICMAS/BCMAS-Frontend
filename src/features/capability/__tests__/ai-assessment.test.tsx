import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMockUser } from "@/config/mock-users";
import type { MockUser } from "@/types/user";

import { AiAssessmentView } from "../components/ai-assessment";
import { AiScoreQueueView, AiScoreReviewView } from "../components/ai-score-review";
import { EvidenceReviewView } from "../components/review";
import { assessmentQuestions, recommendScore } from "../services/ai-assessor";
import {
  aiReviewQueue,
  decide,
  getAssessment,
  levelDescription,
  myAssessment,
  resetCapability,
  reviewAiScore,
  saveAiAnswer,
  saveSelfRating,
  stageOf,
  startAiAssessment,
  submitAiAssessment,
  submitSelfAssessment,
} from "../services/capability";

// Part 2 of the capability assessment (FRD 3.3, 4.1): the AI assessor asks about every skill, recommends
// a level from the answers, the HRBP confirms or overrides each score, and only then the reviewer verifies.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
let current: MockUser | null = null;
vi.mock("@/features/talent/use-hydrated-user", () => ({ useHydratedUser: () => current }));

const JAMES = getMockUser("user-james");
const MICHAEL = getMockUser("user-michael");
const PRIYA = getMockUser("user-priya");
const SARAH = getMockUser("user-sarah");
const JAMES_ID = "cycle-h2-emp-8721";
const ELENA = "cycle-h2-emp-7710";

function submitJamesSelf() {
  for (const i of myAssessment(JAMES)!.items) saveSelfRating(JAMES, JAMES_ID, i.skillId, 3);
  submitSelfAssessment(JAMES, JAMES_ID);
}

function answerEverySkill() {
  startAiAssessment(JAMES, JAMES_ID, "text");
  for (const i of myAssessment(JAMES)!.items) {
    saveAiAnswer(JAMES, JAMES_ID, i.skillId, 0, `Last quarter I did this. ${levelDescription(i.skillId, i.required)}`);
  }
}

beforeEach(() => {
  resetCapability();
  current = JAMES;
});

describe("AI assessor questions and scoring", () => {
  it("asks three questions per skill: a scenario on the required level, a real example and a stretch", () => {
    const item = myAssessment(JAMES)!.items[0]!;
    const qs = assessmentQuestions(item);
    expect(qs).toHaveLength(3);
    expect(qs[0]).toContain(levelDescription(item.skillId, item.required));
    expect(qs[1]).toMatch(/12 months/);
  });

  it("recommends the highest level the answers cover, and no score for answers that cover nothing", () => {
    const item = myAssessment(JAMES)!.items[0]!;
    const strong = recommendScore(item, [levelDescription(item.skillId, item.required)], new Date().toISOString());
    expect(strong.level).toBeGreaterThanOrEqual(item.required);
    expect(strong.coverage.find((c) => c.level === item.required)!.percent).toBeGreaterThanOrEqual(75);
    expect(recommendScore(item, ["I like my team."], new Date().toISOString()).level).toBeNull();
  });
});

describe("AI assessment rules", () => {
  it("opens only after the self-assessment is submitted, and needs an answer for every skill", () => {
    expect(() => startAiAssessment(JAMES, JAMES_ID, "voice")).toThrow(/Submit your self-assessment first/);
    submitJamesSelf();
    expect(stageOf(myAssessment(JAMES)!)).toBe("ai_assessment");
    expect(() => saveAiAnswer(JAMES, JAMES_ID, myAssessment(JAMES)!.items[0]!.skillId, 0, "x")).toThrow(/Start the AI assessment/);
    startAiAssessment(JAMES, JAMES_ID, "voice");
    expect(myAssessment(JAMES)!.ai).toMatchObject({ status: "started", mode: "voice" });
    expect(() => submitAiAssessment(JAMES, JAMES_ID)).toThrow(/every skill/);
    expect(() => startAiAssessment(MICHAEL, JAMES_ID, "text")).toThrow();
  });

  it("scores every skill on submission and cannot be changed afterwards", () => {
    submitJamesSelf();
    answerEverySkill();
    submitAiAssessment(JAMES, JAMES_ID);
    const ai = myAssessment(JAMES)!.ai!;
    expect(ai.status).toBe("scored");
    expect(ai.skills.every((s) => s.recommendation && !s.review)).toBe(true);
    expect(stageOf(myAssessment(JAMES)!)).toBe("ai_review");
    expect(() => saveAiAnswer(JAMES, JAMES_ID, ai.skills[0]!.skillId, 1, "more")).toThrow(/already submitted/);
    expect(aiReviewQueue(PRIYA).map((a) => a.id)).toContain(JAMES_ID);
    expect(aiReviewQueue(JAMES)).toEqual([]);
  });

  it("lets only the HRBP confirm, and an override needs a different level and a reason", () => {
    const skill = getAssessment(PRIYA, ELENA)!.ai!.skills[0]!;
    expect(() => reviewAiScore(SARAH, ELENA, skill.skillId, { decision: "confirmed" })).toThrow(/Only the HRBP/);
    expect(() => reviewAiScore(MICHAEL, ELENA, skill.skillId, { decision: "confirmed" })).toThrow(/Only the HRBP/);
    expect(() => reviewAiScore(PRIYA, ELENA, skill.skillId, { decision: "overridden", level: 2, reason: "short" })).toThrow(/reason/);
    expect(() =>
      reviewAiScore(PRIYA, ELENA, skill.skillId, { decision: "overridden", level: skill.recommendation!.level, reason: "Answers were thin." }),
    ).toThrow(/Confirm it instead/);
    const other = skill.recommendation!.level === 1 ? 2 : 1;
    reviewAiScore(PRIYA, ELENA, skill.skillId, { decision: "overridden", level: other, reason: "The example was a team effort." });
    expect(getAssessment(PRIYA, ELENA)!.ai!.skills[0]!.review).toMatchObject({ decision: "overridden", level: other, by: PRIYA.name });
    expect(getAssessment(PRIYA, ELENA)!.events.at(-1)!.action).toBe("AI score overridden");
  });

  it("keeps the reviewer from deciding until every score is confirmed", () => {
    const a = getAssessment(MICHAEL, ELENA)!;
    const first = a.items[0]!;
    expect(() => decide(MICHAEL, ELENA, first.skillId, { decision: "more_evidence", feedback: "More." })).toThrow(/Wait for the HRBP/);
    for (const s of a.ai!.skills) reviewAiScore(PRIYA, ELENA, s.skillId, { decision: "confirmed" });
    const ai = getAssessment(PRIYA, ELENA)!.ai!;
    expect(ai.status).toBe("reviewed");
    expect(ai.reviewedAt).toBeTruthy();
    expect(() => reviewAiScore(PRIYA, ELENA, first.skillId, { decision: "confirmed" })).toThrow(/not waiting/);
    decide(MICHAEL, ELENA, first.skillId, { decision: "more_evidence", feedback: "More." });
    expect(getAssessment(MICHAEL, ELENA)!.items[0]!.verification?.decision).toBe("more_evidence");
  });
});

describe("Screens", () => {
  it("employee: answers every skill with the avatar and submits", async () => {
    submitJamesSelf();
    render(<AiAssessmentView assessmentId="cycle-h2" />);
    expect(screen.getByText("Part 2 of 2")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Start by typing" }));
    const items = myAssessment(JAMES)!.items;
    for (const [n, item] of items.entries()) {
      const q = screen.getByRole("region", { name: `${item.name}, question 1` });
      expect(screen.getByText(`Skill ${n + 1} of ${items.length} · Question 1 of 3`)).toBeTruthy();
      await userEvent.type(within(q).getByLabelText("Your answer"), levelDescription(item.skillId, item.required));
      await userEvent.click(within(q).getByRole("button", { name: "Next" }));
      for (let k = 1; k < 3; k += 1) {
        const last = n === items.length - 1 && k === 2;
        await userEvent.click(screen.getByRole("button", { name: last ? "Review answers" : "Skip" }));
      }
    }
    expect(screen.getByText("Check your answers")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Submit AI assessment" }));
    expect(myAssessment(JAMES)!.ai!.status).toBe("scored");
    expect(screen.getByText("You have submitted the AI assessment")).toBeTruthy();
  });

  it("HRBP: sees the queue, confirms one score and overrides another with a reason", async () => {
    current = PRIYA;
    const { unmount } = render(<AiScoreQueueView />);
    expect(screen.getByRole("link", { name: "Review scores" }).getAttribute("href")).toBe(`/assessments/ai-review/${ELENA}`);
    unmount();
    render(<AiScoreReviewView assessmentId={ELENA} />);
    const [first, second] = getAssessment(PRIYA, ELENA)!.ai!.skills;
    const one = screen.getByRole("region", { name: first!.name });
    await userEvent.click(within(one).getByRole("button", { name: /^Confirm/ }));
    expect(getAssessment(PRIYA, ELENA)!.ai!.skills[0]!.review?.decision).toBe("confirmed");
    const two = screen.getByRole("region", { name: second!.name });
    await userEvent.click(within(two).getByRole("button", { name: "Override" }));
    const form = within(two).getByRole("form", { name: `Override ${second!.name}` });
    const save = within(form).getByRole("button", { name: "Save override" }) as HTMLButtonElement;
    const select = within(form).getByLabelText("Level the answers support") as HTMLSelectElement;
    await userEvent.selectOptions(select, select.options[1]!.value);
    expect(save.disabled).toBe(true);
    await userEvent.type(within(form).getByLabelText(/Reason for the override/), "The project example was led by someone else.");
    await userEvent.click(save);
    expect(getAssessment(PRIYA, ELENA)!.ai!.skills[1]!.review).toMatchObject({ decision: "overridden", level: Number(select.options[1]!.value) });
  });

  it("HR Admin can read the scores but not confirm them", () => {
    current = SARAH;
    render(<AiScoreReviewView assessmentId={ELENA} />);
    expect(screen.getByText(/Only the HRBP confirms AI scores/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Confirm/ })).toBeNull();
  });

  it("reviewer: sees why they cannot decide yet, then the confirmed AI score", () => {
    current = MICHAEL;
    const { unmount } = render(<EvidenceReviewView evidenceId={ELENA} />);
    expect(screen.getByText(/The HRBP is checking the AI capability assessment scores/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Submit Verification" })).toBeNull();
    unmount();
    for (const s of getAssessment(PRIYA, ELENA)!.ai!.skills) reviewAiScore(PRIYA, ELENA, s.skillId, { decision: "confirmed" });
    render(<EvidenceReviewView evidenceId={ELENA} />);
    expect(screen.getAllByText(/AI assessment: .*confirmed by Priya/).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Submit Verification" }).length).toBeGreaterThan(0);
  });
});
