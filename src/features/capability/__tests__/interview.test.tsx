import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getMockUser } from "@/config/mock-users";
import { heygen, resetHeygen, sessionRequests, stubAvatarRoutes } from "@/features/ai/__tests__/fake-heygen";
import type { MockUser } from "@/types/user";

import { AvatarInterviewView } from "../components/ai-assessment";
import { AssessmentResultsView } from "../components/results";
import { coreQuestion, recommendSkill } from "../services/ai-assessor";
import {
  activateCycle,
  addCapabilityEvidence,
  closeCycle,
  createCapabilityCycle,
  decide,
  getAssessment,
  levelDescription,
  myAssessment,
  recordCalibration,
  releaseResults,
  resetCapability,
  saveInterviewAnswer,
  saveSelfRating,
  saveWrittenAnswer,
  stageOf,
  startInterview,
  submitInterview,
  submitSelfAssessment,
} from "../services/capability";
import type { AssessmentItem } from "../types";
import { readyForVerification } from "./ai-helpers";

// BCMS Employee Capability Assessment Developer Guide: self-assessment, AI Avatar interview, evidence,
// BCMS recommendation and line manager verification.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@heygen/liveavatar-web-sdk", () => import("@/features/ai/__tests__/fake-heygen"));
let current: MockUser | null = null;
vi.mock("@/features/talent/use-hydrated-user", () => ({ useHydratedUser: () => current }));

const JAMES = getMockUser("user-james");
const MICHAEL = getMockUser("user-michael");
const SARAH = getMockUser("user-sarah");
const JAMES_ID = "cycle-h2-emp-8721";
const ELENA = "cycle-h2-emp-7710";
const WHY = { adjustmentReason: "Compared with the team's calibration.", nextAction: "Coaching, then new evidence" };
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const mine = () => myAssessment(JAMES)!;
const asManager = (id = JAMES_ID) => getAssessment(MICHAEL, id)!;
const coreIndex = (skillId: string) => mine().interview!.turns.findIndex((t) => t.skillId === skillId && t.kind === "core");

function submitSelf(level = 3) {
  for (const i of mine().items) saveSelfRating(JAMES, JAMES_ID, i.skillId, level);
  submitSelfAssessment(JAMES, JAMES_ID);
}

/** Answers every main question with the required level's description. */
function answerAll() {
  for (const i of mine().items) saveInterviewAnswer(JAMES, JAMES_ID, coreIndex(i.skillId), `Last quarter I did this. ${levelDescription(i.skillId, i.required)}`);
}

const bare = (over: Partial<AssessmentItem> = {}): AssessmentItem => ({
  ...structuredClone(mine().items.find((i) => i.skillId === "skill-k8s")!),
  evidence: [],
  written: "",
  self: 4,
  ...over,
});

beforeEach(() => {
  resetCapability();
  current = JAMES;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("AI Avatar interview", () => {
  it("asks one role-grounded main question per skill, without reading out the rubric", () => {
    const a = mine();
    const talk = a.interview!;
    expect(talk).toMatchObject({ status: "assigned", plannedMinutes: 15 });
    expect(talk.turns.map((t) => t.skillId)).toEqual(a.items.map((i) => i.skillId));
    const cloud = a.items[0]!;
    expect(talk.turns[0]!.question).toBe(coreQuestion(cloud, a.roleTitle));
    expect(talk.turns[0]!.question).toContain(a.roleTitle);
    for (const t of talk.turns) expect(t.question).not.toContain(levelDescription(t.skillId, a.items.find((i) => i.skillId === t.skillId)!.required));
  });

  it("opens after the self-assessment, with consent, for the employee only", () => {
    expect(() => startInterview(JAMES, JAMES_ID, { mode: "text", consent: true })).toThrow(/self-assessment first/);
    submitSelf();
    expect(stageOf(mine())).toBe("interview");
    expect(() => startInterview(JAMES, JAMES_ID, { mode: "voice", consent: false })).toThrow(/Agree/);
    expect(() => startInterview(MICHAEL, JAMES_ID, { mode: "text", consent: true })).toThrow(/not yours/);
    startInterview(JAMES, JAMES_ID, { mode: "voice", consent: true });
    startInterview(JAMES, JAMES_ID, { mode: "text", consent: false }); // resuming needs no new consent
    expect(mine().interview!.consentAt).toBeTruthy();
    expect(mine().interview!.events.map((e) => e.kind)).toEqual(["consent", "started", "resumed"]);
  });

  it("follows up once per skill on what the main answer did not show, while there is time", () => {
    submitSelf();
    startInterview(JAMES, JAMES_ID, { mode: "text", consent: true });
    const [cloud, micro, k8s] = mine().items;
    saveInterviewAnswer(JAMES, JAMES_ID, coreIndex(cloud!.skillId), "I like working with my team.");
    let turns = mine().interview!.turns;
    expect(turns[1]).toMatchObject({ skillId: cloud!.skillId, kind: "follow_up" });
    saveInterviewAnswer(JAMES, JAMES_ID, coreIndex(cloud!.skillId), "Still the same short answer.");
    expect(mine().interview!.turns.filter((t) => t.skillId === cloud!.skillId)).toHaveLength(2); // only one follow-up
    saveInterviewAnswer(JAMES, JAMES_ID, coreIndex(micro!.skillId), levelDescription(micro!.skillId, micro!.required));
    turns = mine().interview!.turns;
    expect(turns.filter((t) => t.skillId === micro!.skillId)).toHaveLength(1); // the answer showed it
    saveInterviewAnswer(JAMES, JAMES_ID, coreIndex(k8s!.skillId), "Not much to say.", 16 * 60); // time is up
    expect(mine().interview!.turns.filter((t) => t.skillId === k8s!.skillId)).toHaveLength(1);
  });

  it("needs every main question answered, then BCMS recommends a level per skill for the manager", () => {
    submitSelf();
    startInterview(JAMES, JAMES_ID, { mode: "text", consent: true });
    expect(() => submitInterview(JAMES, JAMES_ID)).toThrow(/every skill/);
    expect(() => decide(MICHAEL, JAMES_ID, "skill-cloud", { decision: "verified", feedback: "x" })).toThrow(/AI interview/);
    answerAll();
    submitInterview(JAMES, JAMES_ID, 14 * 60);
    expect(stageOf(asManager())).toBe("awaiting_verification");
    const rec = asManager().items[0]!.recommendation!;
    expect(rec).toMatchObject({ engine: { model: "sample-rubric-match", configVersion: "interview-15min/core-v1" } });
    expect(rec.level).toBeGreaterThanOrEqual(asManager().items[0]!.required);
    expect(rec.rationale).toMatch(/not averaged/);
    expect(rec.references.some((r) => r.label.startsWith("Interview"))).toBe(true);
    expect(mine().items.every((i) => i.recommendation === null)).toBe(true); // pending until verified and released
    expect(asManager().events.map((e) => e.action)).toContain("BCMS recommendations generated");
    expect(() => saveInterviewAnswer(JAMES, JAMES_ID, 0, "more")).toThrow(/already submitted/);
  });

  it("lets the manager decide without a recommendation once the interview has closed", () => {
    submitSelf();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 13 * 86_400_000 }); // the cycle ended on day 12
    expect(() => startInterview(JAMES, JAMES_ID, { mode: "text", consent: true })).toThrow(/closed/);
    decide(MICHAEL, JAMES_ID, "skill-cloud", { decision: "verified", feedback: "Clear evidence." });
    expect(asManager().items[0]!.verification).toMatchObject({ recommendation: null, adjustmentReason: null });
  });
});
describe("BCMS recommendation", () => {
  it("recommends the highest level adequately demonstrated, never one above it", () => {
    const k8s = bare();
    const at4 = recommendSkill({ ...k8s, written: levelDescription(k8s.skillId, 4) }, { turns: [], profileVersion: "V1", plannedMinutes: 15 });
    expect(at4.level).toBe(4);
    expect(at4.references[0]!.label).toBe("Written answer");
    const both = recommendSkill(
      { ...k8s, written: `${levelDescription(k8s.skillId, 4)} ${levelDescription(k8s.skillId, 5)}` },
      { turns: [], profileVersion: "V1", plannedMinutes: 15 },
    );
    expect(both.level).toBe(5);
  });

  it("flags insufficient and conflicting information instead of inventing a level", () => {
    const none = recommendSkill(bare({ self: 5 }), { turns: [], profileVersion: "V1", plannedMinutes: 15 });
    expect(none).toMatchObject({ level: null, confidence: "low" });
    expect(none.flags.join(" ")).toMatch(/Not enough information.*not covered in the AI interview.*without work evidence/);
    expect(none.furtherInformation.length).toBeGreaterThan(0);
    const k8s = bare();
    const low = recommendSkill({ ...k8s, self: 5, written: levelDescription(k8s.skillId, 2) }, { turns: [], profileVersion: "V1", plannedMinutes: 15 });
    expect(low.level).toBe(2);
    expect(low.flags.join(" ")).toMatch(/self-rating \(Level 5 – Expert\) differs from the recommendation by 3 levels/);
    expect(low.notYetDemonstrated.every((t) => t.startsWith(`Level ${k8s.required}`))).toBe(true);
  });

  it("treats a certificate as learning, not workplace proficiency", () => {
    const k8s = bare();
    const certificate = { id: "c", title: "Certificate", fileNames: ["c.pdf"], notes: levelDescription(k8s.skillId, 4), workDate: day(-10), addedAt: "", kind: "certificate" as const };
    const rec = recommendSkill({ ...k8s, evidence: [certificate] }, { turns: [], profileVersion: "V1", plannedMinutes: 15 });
    expect(rec.level).toBeNull();
    expect(rec.criteria.filter((c) => c.level === 4).every((c) => c.judgement !== "met")).toBe(true);
    expect(rec.flags.join(" ")).toMatch(/Only a certificate/);
  });
});

describe("Supporting evidence", () => {
  it("links one item to several skills, and allows an explanation without a document", () => {
    addCapabilityEvidence(JAMES, JAMES_ID, "skill-cloud", { title: "Platform rebuild", fileNames: ["r.pdf"], notes: "", workDate: day(-5), alsoFor: ["skill-k8s"] });
    const [cloud, k8s] = [mine().items.find((i) => i.skillId === "skill-cloud")!, mine().items.find((i) => i.skillId === "skill-k8s")!];
    expect(cloud.evidence.at(-1)!.id).toBe(k8s.evidence.at(-1)!.id);
    expect(k8s.evidence.at(-1)!.skillIds).toEqual(["skill-cloud", "skill-k8s"]);
    const explain = { title: "Incident review", fileNames: [], workDate: day(-5), kind: "explanation" as const };
    expect(() => addCapabilityEvidence(JAMES, JAMES_ID, "skill-k8s", { ...explain, notes: "Short." })).toThrow(/20 characters/);
    expect(() => addCapabilityEvidence(JAMES, JAMES_ID, "skill-k8s", { ...explain, kind: "work", notes: "" })).toThrow(/explain the work instead/);
    addCapabilityEvidence(JAMES, JAMES_ID, "skill-k8s", { ...explain, notes: "I led the cluster incident review and changed the upgrade process." });
    expect(mine().items.find((i) => i.skillId === "skill-k8s")!.evidence.at(-1)).toMatchObject({ kind: "explanation", fileNames: [] });
  });

  it("updates the recommendation when evidence arrives after the interview", () => {
    submitSelf();
    startInterview(JAMES, JAMES_ID, { mode: "text", consent: true });
    for (const i of mine().items) saveInterviewAnswer(JAMES, JAMES_ID, coreIndex(i.skillId), "I helped on a project last year.");
    submitInterview(JAMES, JAMES_ID);
    const k8s = asManager().items.find((i) => i.skillId === "skill-k8s")!;
    expect(k8s.recommendation!.level).toBeNull();
    addCapabilityEvidence(JAMES, JAMES_ID, "skill-k8s", { title: "Cluster design", fileNames: ["k.pdf"], notes: levelDescription(k8s.skillId, k8s.required), workDate: day(-5) });
    expect(asManager().items.find((i) => i.skillId === "skill-k8s")!.recommendation!.level).toBe(k8s.required);
    expect(asManager().events.at(-1)!.action).toBe("Recommendation updated");
  });

  it("can be required for high self-ratings, and the interview length is configured per cycle", () => {
    readyForVerification(ELENA);
    for (const i of asManager(ELENA).items) decide(MICHAEL, ELENA, i.skillId, { decision: "not_verified", level: 1, feedback: "x", ...WHY });
    recordCalibration(SARAH, "cycle-h2", "Compared decisions across reviewers.");
    releaseResults(SARAH, "cycle-h2");
    closeCycle(SARAH, "cycle-h2");
    const id = createCapabilityCycle(SARAH, { name: "Next", scope: "Entire organisation", year: 2030, cyclesPerYear: 1, number: 1 });
    const dates = { startsOn: day(0), endsOn: day(20), verifyBy: day(30) };
    expect(() => activateCycle(SARAH, id, { ...dates, interviewMinutes: 25 })).toThrow(/10 to 20/);
    activateCycle(SARAH, id, { ...dates, interviewMinutes: 20, evidenceRequiredFrom: 4 });
    const a = mine();
    expect(a.interview!.plannedMinutes).toBe(20);
    for (const i of a.items) saveSelfRating(JAMES, a.id, i.skillId, i.skillId === "skill-cloud" ? 4 : 3);
    saveWrittenAnswer(JAMES, a.id, "skill-cloud", "I design our landing zones.");
    expect(() => submitSelfAssessment(JAMES, a.id)).toThrow(/Cloud Infrastructure Design/);
    addCapabilityEvidence(JAMES, a.id, "skill-cloud", { title: "Design", fileNames: ["d.pdf"], notes: "", workDate: day(-3) });
    submitSelfAssessment(JAMES, a.id);
    expect(mine().items[0]!.written).toBe("I design our landing zones.");
  });
});

describe("Screens", () => {
  it("employee: consents, answers with a follow-up, wraps up and submits", async () => {
    submitSelf();
    const { unmount } = render(<AvatarInterviewView assessmentId="cycle-h2" />);
    expect(screen.getByText("Step 2 of 3")).toBeTruthy();
    expect(screen.getByRole("region", { name: "How the interview works" }).textContent).toMatch(/about 15 minutes/);
    const start = screen.getByRole("button", { name: "Start by typing" }) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    await userEvent.click(screen.getByRole("checkbox", { name: /I agree to take part/ }));
    await userEvent.click(start);
    const first = mine().items[0]!;
    const main = screen.getByRole("region", { name: `${first.name}, main question` });
    await userEvent.type(within(main).getByLabelText("Your answer"), "I like my team.");
    await userEvent.click(within(main).getByRole("button", { name: "Next" }));
    expect(screen.getByRole("region", { name: `${first.name}, follow-up` })).toBeTruthy();
    unmount();
    // Answer the rest, then come back: the page opens on the wrap-up.
    act(() => {
      answerAll();
      const turns = mine().interview!.turns;
      turns.forEach((t, i) => (t.answer.trim() ? null : saveInterviewAnswer(JAMES, JAMES_ID, i, "We measured the result together.")));
    });
    render(<AvatarInterviewView assessmentId="cycle-h2" />);
    expect(screen.getByRole("heading", { name: "Wrap-up" })).toBeTruthy();
    await userEvent.type(screen.getByLabelText(/add or clarify/), "Nothing else.");
    await userEvent.click(screen.getByRole("button", { name: "Submit interview" }));
    expect(mine().interview).toMatchObject({ status: "submitted", closingNote: "Nothing else." });
    expect(screen.getByText("You have finished the AI interview")).toBeTruthy();
  });

  it("employee: the video interviewer reads each question on video, never the answers, and ends at the wrap-up", async () => {
    resetHeygen();
    const spoken = stubAvatarRoutes();
    submitSelf();
    startInterview(JAMES, JAMES_ID, { mode: "text", consent: true });
    render(<AvatarInterviewView assessmentId="cycle-h2" />);
    const panel = await screen.findByRole("region", { name: "Video interviewer" });
    expect(panel.textContent).toMatch(/The interview questions are sent to our voice and video services to create .+'s voice and video/);
    expect(panel.textContent).not.toMatch(/ElevenLabs|Simli|HeyGen|Google Cloud/);
    expect(panel.textContent).not.toMatch(/repeat things you said/);
    await userEvent.click(within(panel).getByRole("button", { name: "Start video interviewer" }));
    await screen.findByRole("button", { name: "Stop video interviewer" });
    // Long enough for the planned interview, not the coach's 10 minutes.
    expect(sessionRequests).toEqual([{ purpose: "interview", minutes: 15 }]);
    const turns = mine().interview!.turns;
    await waitFor(() => expect(spoken).toEqual([turns[0]!.question]));
    expect(heygen.messages.map((m) => m.type)).toEqual(["agent.speak", "agent.speak_end"]);

    await userEvent.click(screen.getByRole("button", { name: "Repeat question" }));
    await waitFor(() => expect(spoken).toHaveLength(2));
    const first = mine().items[0]!;
    const main = screen.getByRole("region", { name: `${first.name}, main question` });
    await userEvent.type(within(main).getByLabelText("Your answer"), "I like my team.");
    await userEvent.click(within(main).getByRole("button", { name: "Next" }));
    const next = mine().interview!.turns[1]!.question;
    await waitFor(() => expect(spoken.at(-1)).toBe(next));
    expect(spoken.join(" ")).not.toContain("I like my team.");

    // Everything else answered: the last question's button wraps up, which ends the video session.
    act(() => mine().interview!.turns.forEach((t, i) => (i > 1 && !t.answer.trim() ? saveInterviewAnswer(JAMES, JAMES_ID, i, "We measured it.") : null)));
    while (!screen.queryByRole("button", { name: "Wrap up" })) {
      const button = screen.queryByRole("button", { name: "Next" }) ?? screen.getByRole("button", { name: "Skip" });
      await userEvent.click(button);
    }
    await userEvent.click(screen.getByRole("button", { name: "Wrap up" }));
    expect(await screen.findByRole("heading", { name: "Wrap-up" })).toBeTruthy();
    await waitFor(() => expect(heygen.stopped).toBe(1));
  });

  it("employee: after release, sees required, BCMS-recommended and manager-verified levels separately", () => {
    submitSelf();
    readyForVerification(JAMES_ID);
    for (const i of asManager().items) decide(MICHAEL, JAMES_ID, i.skillId, { decision: "verified", feedback: "Good.", ...WHY });
    recordCalibration(SARAH, "cycle-h2", "Compared decisions across reviewers.");
    releaseResults(SARAH, "cycle-h2");
    render(<AssessmentResultsView assessmentId="current" />);
    const cloud = screen.getByRole("region", { name: "Cloud Infrastructure Design" });
    for (const label of ["Required", "BCMS recommended", "Manager verified", "Self-rated"]) expect(within(cloud).getByText(label)).toBeTruthy();
  });
});
