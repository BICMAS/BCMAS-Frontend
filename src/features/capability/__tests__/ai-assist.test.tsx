import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMockUser } from "@/config/mock-users";
import type { MockUser } from "@/types/user";

import { EvidenceReviewView } from "../components/review";
import {
  addCapabilityEvidence,
  decide,
  getAssessment,
  levelDescription,
  myAssessment,
  resetCapability,
  saveSelfRating,
  submitSelfAssessment,
} from "../services/capability";
import { suggestDecision } from "../services/evidence-assist";
import { evidenceWarnings, hasRecentWorkEvidence } from "../services/scoring";
import { readyForVerification } from "./ai-helpers";

// AI help for reviewers: advisory evidence suggestions.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
let current: MockUser | null = null;
vi.mock("@/features/talent/use-hydrated-user", () => ({
  useHydratedUser: () => current,
}));

const JAMES = getMockUser("user-james");
const MICHAEL = getMockUser("user-michael");
const JAMES_ID = "cycle-h2-emp-8721";
const ELENA = "cycle-h2-emp-7710";
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** James's second skill, which has no evidence in the sample data. */
const skill = () => myAssessment(JAMES)!.items[1]!;
const required = () => levelDescription(skill().skillId, skill().required);
const item = () => getAssessment(MICHAEL, JAMES_ID)!.items[1]!;

function submitJames() {
  for (const i of myAssessment(JAMES)!.items) saveSelfRating(JAMES, JAMES_ID, i.skillId, 3);
  submitSelfAssessment(JAMES, JAMES_ID);
  readyForVerification(JAMES_ID);
}

beforeEach(() => {
  resetCapability();
  readyForVerification(ELENA);
  current = JAMES;
});

describe("AI evidence suggestion", () => {
  it("suggests Verified when recent work evidence covers the required level, quoting it word for word", () => {
    const notes = `I led the rollout last quarter. ${required()}`;
    addCapabilityEvidence(JAMES, JAMES_ID, skill().skillId, {
      title: "Rollout",
      fileNames: ["r.pdf"],
      notes,
      workDate: day(-20),
    });
    const s = suggestDecision(item());
    expect(s.suggestion.decision).toBe("verified");
    expect(s.suggestion.level).toBeGreaterThanOrEqual(item().required);
    expect(s.criteria.every((c) => c.judgement === "met")).toBe(true);
    for (const c of s.criteria) expect(notes).toContain(c.quote!.text);
    expect(s.draftFeedback).toMatch(/Your evidence shows/);
  });

  it("asks for more evidence, with questions, when nothing matches", () => {
    addCapabilityEvidence(JAMES, JAMES_ID, skill().skillId, {
      title: "Misc",
      fileNames: ["m.pdf"],
      notes: "Weekly update.",
      workDate: day(-5),
    });
    const s = suggestDecision(item());
    expect(s.suggestion).toEqual({ decision: "more_evidence", level: null });
    expect(s.criteria.every((c) => c.judgement === "not_evidenced" && c.quote === null && c.question)).toBe(true);
  });

  it("does not suggest or allow Verified when all the evidence is over 12 months old", () => {
    addCapabilityEvidence(JAMES, JAMES_ID, skill().skillId, {
      title: "Old rollout",
      fileNames: ["r.pdf"],
      notes: required(),
      workDate: day(-500),
    });
    const s = suggestDecision(item());
    expect(s.criteria.every((c) => c.judgement === "met")).toBe(true);
    expect(s.suggestion.decision).toBe("more_evidence");
    expect(hasRecentWorkEvidence(item())).toBe(false);
    expect(evidenceWarnings(item())[0]).toMatch(/more than 12 months old/);
    submitJames();
    expect(() =>
      decide(MICHAEL, JAMES_ID, item().skillId, {
        decision: "verified",
        feedback: "Good.",
      }),
    ).toThrow(/last 12 months/);
  });

  it("records the suggestion the reviewer started from, next to their own decision", () => {
    addCapabilityEvidence(JAMES, JAMES_ID, skill().skillId, {
      title: "Rollout",
      fileNames: ["r.pdf"],
      notes: required(),
      workDate: day(-20),
    });
    submitJames();
    const s = suggestDecision(item());
    decide(MICHAEL, JAMES_ID, item().skillId, {
      decision: "more_evidence",
      feedback: "Show one more.",
      aiSuggestion: s.suggestion,
    });
    expect(item().verification).toMatchObject({
      decision: "more_evidence",
      aiSuggestion: s.suggestion,
    });
    expect(getAssessment(MICHAEL, JAMES_ID)!.events.at(-1)!.detail).toMatch(/started from AI suggestion: Verified/);
  });
});

describe("Screens", () => {
  it("reviewer: asks for a suggestion, starts from it and still submits the decision", async () => {
    current = MICHAEL;
    render(<EvidenceReviewView evidenceId={ELENA} />);
    const a = getAssessment(MICHAEL, ELENA)!;
    const first = a.items[0]!;
    const region = screen.getByRole("region", { name: first.name });
    expect(
      within(region).queryByRole("region", {
        name: `AI suggestion for ${first.name}`,
      }),
    ).toBeNull();
    await userEvent.click(
      within(region).getByRole("button", {
        name: `Get AI suggestion for ${first.name}`,
      }),
    );
    const panel = within(region).getByRole("region", {
      name: `AI suggestion for ${first.name}`,
    });
    expect(within(panel).getByText(/does not open attached files/)).toBeTruthy();
    await userEvent.click(within(panel).getByRole("button", { name: "Use as a starting point" }));
    const feedback = within(region).getByLabelText(/Feedback for Employee/) as HTMLTextAreaElement;
    expect(feedback.value).not.toBe("");
    expect(within(region).getByText(/Filled in from the AI suggestion/)).toBeTruthy();
    await userEvent.click(within(region).getByRole("button", { name: "Submit Verification" }));
    const expected = suggestDecision(first).suggestion;
    expect(getAssessment(MICHAEL, ELENA)!.items[0]!.verification).toMatchObject({ decision: expected.decision, aiSuggestion: expected });
  });
});
