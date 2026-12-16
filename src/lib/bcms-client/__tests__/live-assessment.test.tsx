import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The session is kept in localStorage, which this test environment lacks.
vi.hoisted(() => {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k), clear: () => data.clear(), key: () => null, length: 0 },
  });
});

import { LiveAssessment } from "@/features/capability/components/live/live-assessment";
import { LiveCycle } from "@/features/capability/components/live/live-cycles";
import { canDecide, canDisagree, decisionProblems, evidenceItems, selfAssessmentOpen } from "@/features/capability/components/live/rules";
import { LiveMemberDetail } from "@/features/manager/components/live-team";
import type { Assessment, AssessmentItem, Cycle } from "@/lib/bcms-client/types";
import { useSessionStore } from "@/stores/session-store";

import { fakeBcms, refuse } from "./fake-bcms";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/me" }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const ID = "11111111-2222-4333-8444-555555555555";
const ITEM = "22222222-2222-4333-8444-555555555555";
const ME = "99999999-2222-4333-8444-555555555555";
const TODAY = "2027-01-10";
const item: AssessmentItem = {
  id: ITEM, skillKey: "sql", name: "SQL", category: "technical", required: 4, essential: true, self: null, written: null, recommendation: null,
  decision: null, outcome: null, disagreement: null, history: [], evidenceIds: [],
};
const viewer = { isEmployee: false, isReviewer: false, isSecondReviewer: false, canSeeAll: false };
const base: Assessment = {
  id: ID, status: "in_progress",
  cycle: { id: ID, name: "January review", period: "Jan - Jun", status: "active", startsOn: "2027-01-01", endsOn: "2999-01-31", verifyBy: "2999-02-28", evidenceRequiredFrom: 5 },
  employee: { id: ID, name: "Ada Obi", department: "IT", jobRoleTitle: "Engineer" }, reviewer: { id: ME, name: "Max Reed" }, deadline: "2999-01-31", extension: null,
  submittedAt: null, releasedAt: null, disagreeUntil: null, viewer: { ...viewer, isEmployee: true }, items: [item], evidence: [], adjustments: [], events: [],
};
const submitted = { ...base, status: "submitted" as const, submittedAt: "2027-01-05T00:00:00Z", items: [{ ...item, self: 4 }] };
const reviewing = { ...submitted, viewer: { ...viewer, isReviewer: true } };

beforeEach(() =>
  useSessionStore.getState().setLiveUser({
    id: `live-${ME}`, name: "Max Reed", email: "max@acme.example", roleLabel: "Line Manager", portal: "line_manager", jobTitle: "", avatarUrl: "", organisationId: "o", organisationName: "Acme",
    permissions: ["assessments.view", "assessments.manage"], unreadNotifications: 0,
  }),
);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  useSessionStore.getState().clearLiveUser();
});

describe("What each person may do with an assessment", () => {
  it("lets the employee rate until they submit or the deadline passes", () => {
    expect(selfAssessmentOpen({ ...base, deadline: TODAY }, TODAY)).toBe(true);
    expect(selfAssessmentOpen({ ...base, deadline: "2027-01-09" }, TODAY)).toBe(false);
    expect(selfAssessmentOpen(submitted, TODAY)).toBe(false);
    expect(selfAssessmentOpen(reviewing, TODAY)).toBe(false);
  });

  it("takes evidence after submission only where it was asked for or is disputed", () => {
    expect(evidenceItems(base, TODAY)).toHaveLength(1);
    expect(evidenceItems(submitted, TODAY)).toHaveLength(0);
    const asked = { ...item, decision: { decision: "more_evidence" as const, feedback: "", at: "" } };
    expect(evidenceItems({ ...submitted, items: [asked] }, TODAY)).toEqual([asked]);
    const disputed = { ...item, disagreement: { reason: "", at: "", reviewerUserId: null, outcome: null, decidedAt: null } };
    const closed = { ...submitted, releasedAt: "2027-01-06", cycle: { ...base.cycle, status: "completed" as const }, items: [disputed, item] };
    expect(evidenceItems(closed, TODAY)).toEqual([disputed]);
  });

  it("lets only the reviewer decide, and after release only new evidence", () => {
    expect(canDecide(reviewing, item)).toBe(true);
    expect(canDecide(submitted, item)).toBe(false);
    expect(canDecide({ ...reviewing, submittedAt: null }, item)).toBe(false);
    const released = { ...reviewing, releasedAt: "2027-01-06" };
    expect(canDecide(released, item)).toBe(false);
    expect(canDecide(released, { ...item, history: [{ decision: "more_evidence", feedback: "", at: "" }] })).toBe(true);
  });

  it("lets the employee disagree once, with a level, within the time given", () => {
    const released = { ...submitted, releasedAt: "2027-01-06", disagreeUntil: TODAY };
    const result = { ...item, outcome: { result: "not_verified", level: 2 } };
    expect(canDisagree(released, result, TODAY)).toBe(true);
    expect(canDisagree(released, result, "2027-01-11")).toBe(false);
    expect(canDisagree(released, { ...result, outcome: { result: "not_verified", level: null } }, TODAY)).toBe(false);
  });

  it("finds the problems BCMS would refuse a decision for", () => {
    const draft = { decision: "not_verified" as const, level: 4, feedback: "Good", adjustmentReason: "", nextAction: "" };
    expect(Object.keys(decisionProblems(item, draft))).toEqual(["level", "nextAction"]);
    expect(decisionProblems(item, { ...draft, level: 3, nextAction: "Pair on queries" })).toEqual({});
    expect(decisionProblems({ ...item, recommendation: { level: 5 } }, { ...draft, decision: "verified" })).toHaveProperty("adjustmentReason");
    expect(decisionProblems(item, { ...draft, decision: "more_evidence", level: null })).toEqual({});
  });
});

describe("Assessments from BCMS", () => {
  it("saves each self-rating, then submits", async () => {
    const rated = { ...base, items: [{ ...item, self: 5 }] };
    const bcms = fakeBcms({
      "GET /assessments/mine": { assessment: base },
      [`PUT /assessments/${ID}/items/${ITEM}/self-rating`]: { assessment: rated },
      [`POST /assessments/${ID}/submit`]: () => refuse(422, "NOT_READY", "The self-assessment is not complete", { problems: ['Add evidence for "SQL" (rated 5)'] }),
    });
    render(<LiveAssessment assessmentId="current" />);
    const submit = await screen.findByRole<HTMLButtonElement>("button", { name: "Submit" });
    expect(submit.disabled).toBe(true);
    await userEvent.selectOptions(screen.getByLabelText("Your level for SQL"), "5");
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Submit" }).disabled).toBe(false));
    expect(bcms.sent("PUT", `/assessments/${ID}/items/${ITEM}/self-rating`)[0]!.body).toEqual({ level: 5 });
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Submit" }));
    // BCMS's own reasons are shown.
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("The self-assessment is not complete", { description: 'Add evidence for "SQL" (rated 5)' }));
  });

  it("sends evidence as a form with its files and skills", async () => {
    const bcms = fakeBcms({ [`GET /assessments/${ID}`]: { assessment: base }, [`POST /assessments/${ID}/evidence`]: { evidenceId: "e", assessment: base } });
    render(<LiveAssessment assessmentId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add evidence" }));
    const dialog = within(await screen.findByRole("dialog"));
    await userEvent.click(dialog.getByRole("button", { name: "Add evidence" }));
    expect(dialog.getByText("Attach at least one file")).toBeTruthy();
    await userEvent.type(dialog.getByLabelText("Title"), "Query review");
    await userEvent.upload(dialog.getByLabelText("Files"), new File(["x"], "review.pdf", { type: "application/pdf" }));
    await userEvent.click(dialog.getByRole("button", { name: "Add evidence" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const form = bcms.sent("POST", `/assessments/${ID}/evidence`)[0]!.body as FormData;
    expect([form.get("title"), form.get("kind"), form.get("skillIds"), (form.get("files") as File).name]).toEqual(["Query review", "work", ITEM, "review.pdf"]);
  });

  it("records the reviewer's decision with the next action", async () => {
    const bcms = fakeBcms({ [`GET /assessments/${ID}`]: { assessment: reviewing }, [`POST /assessments/${ID}/items/${ITEM}/decision`]: { assessment: reviewing } });
    render(<LiveAssessment assessmentId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: "Decide SQL" }));
    const dialog = within(await screen.findByRole("dialog"));
    await userEvent.click(dialog.getByLabelText(/^Not verified/));
    await userEvent.selectOptions(dialog.getByLabelText("Level seen"), "2");
    await userEvent.type(dialog.getByLabelText("Feedback"), "Needs joins");
    await userEvent.type(dialog.getByLabelText("Next action"), "Take the SQL course");
    await userEvent.click(dialog.getByRole("button", { name: "Save decision" }));
    await waitFor(() => expect(bcms.sent("POST", `/assessments/${ID}/items/${ITEM}/decision`)).toHaveLength(1));
    expect(bcms.calls.at(-1)!.body).toEqual({ decision: "not_verified", level: 2, feedback: "Needs joins", nextAction: "Take the SQL course" });
  });

  it("offers the disagreement to its second reviewer, without the more-evidence choice", async () => {
    const disputed = { ...item, outcome: { result: "not_verified", level: 2 }, disagreement: { reason: "I lead this work", at: TODAY, reviewerUserId: ME, outcome: null, decidedAt: null } };
    fakeBcms({ [`GET /assessments/${ID}`]: { assessment: { ...submitted, releasedAt: TODAY, viewer: { ...viewer, isSecondReviewer: true }, items: [disputed] } } });
    render(<LiveAssessment assessmentId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: "Decide the disagreement" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByLabelText(/^Verified/)).toBeTruthy();
    expect(dialog.queryByLabelText("Ask for more evidence")).toBeNull();
  });

  it("says so when no assessment is open", async () => {
    fakeBcms({ "GET /assessments/mine": { assessment: null } });
    render(<LiveAssessment assessmentId="current" />);
    expect(await screen.findByText("No assessment is open")).toBeTruthy();
  });
});

describe("Assessment cycles from BCMS", () => {
  const cycle: Cycle = {
    id: ID, name: "January review", year: 2027, cyclesPerYear: 2, number: 1, period: "Jan - Jun 2027", status: "scheduled", interviewMinutes: null, evidenceRequiredFrom: null, excluded: null,
    activatedAt: null, closedAt: null, scope: "Entire organisation", verificationDeadline: "2027-06-30", startsOn: null, endsOn: null, verifyBy: null, assessmentCount: 0, calibration: null,
  };
  it("explains why nobody can be assessed yet", async () => {
    const bcms = fakeBcms({
      [`GET /assessment-cycles/${ID}`]: { cycle },
      [`POST /assessment-cycles/${ID}/activate`]: () => refuse(422, "NOBODY_TO_ASSESS", "Nobody in scope can be assessed yet", { excluded: [{ employeeId: ID, name: "Ada Obi", reason: "Not mapped to a job role" }] }),
    });
    render(<LiveCycle cycleId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: "Activate" }));
    const dialog = within(await screen.findByRole("dialog"));
    await userEvent.type(dialog.getByLabelText("Starts"), "2027-02-01");
    await userEvent.type(dialog.getByLabelText("Self-assessment ends"), "2027-01-01");
    await userEvent.click(dialog.getByRole("button", { name: "Activate" }));
    expect(dialog.getByText("The dates must run in order.")).toBeTruthy();
    expect(bcms.calls.filter((c) => c.method === "POST")).toHaveLength(0);
    await userEvent.clear(dialog.getByLabelText("Self-assessment ends"));
    await userEvent.type(dialog.getByLabelText("Self-assessment ends"), "2027-03-01");
    await userEvent.click(dialog.getByRole("button", { name: "Activate" }));
    expect(await dialog.findByText("Not mapped to a job role")).toBeTruthy();
    expect(bcms.calls.at(-1)!.body).toEqual({ startsOn: "2027-02-01", endsOn: "2027-03-01", verifyBy: "2027-06-30", evidenceRequiredFrom: null });
  });

  it("releases only after calibration, and lists who was not ready", async () => {
    const active = { ...cycle, status: "active" as const, assessmentCount: 2, calibration: { note: "Compared with two managers", at: TODAY } };
    fakeBcms({
      [`GET /assessment-cycles/${ID}`]: { cycle: active },
      [`GET /assessment-cycles/${ID}/assessments`]: { assessments: [] },
      [`POST /assessment-cycles/${ID}/release`]: { released: 1, skipped: [{ assessmentId: ID, name: "Sam Lee", reason: "Some skills have no decision yet" }] },
    });
    render(<LiveCycle cycleId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: "Release results" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Release" }));
    expect(await screen.findByText("Some skills have no decision yet")).toBeTruthy();
    expect(toast.success).toHaveBeenCalledWith("1 released, 1 not ready");
  });
});

describe("Manager Hub from BCMS", () => {
  it("sends only the levels the manager chose, including none", async () => {
    const skill = { name: "SQL", category: "technical", requiredLevel: 4, selfAssessedLevel: 3, selfAssessedAt: TODAY, verifiedLevel: null, verifiedAt: null, status: "pending_verification", gap: null };
    const member = {
      id: ID, employeeCode: "E1", fullName: "Ada Obi", email: "", mappingStatus: "aligned", jobRole: { id: ID, title: "Engineer" }, department: null,
      summary: { skillsRequired: 2, skillsVerified: 0, pendingVerification: 2, notAssessed: 0, lastSubmittedAt: TODAY, score: null }, skills: [{ ...skill, skillKey: "sql" }, { ...skill, skillKey: "git", name: "Git" }],
    };
    const bcms = fakeBcms({ [`GET /manager/team/members/${ID}/capabilities`]: { member }, [`POST /manager/team/members/${ID}/capabilities/verify`]: { member } });
    render(<LiveMemberDetail memberId={ID} />);
    await userEvent.selectOptions(await screen.findByLabelText("Verified level for Git"), "0");
    await userEvent.click(screen.getByRole("button", { name: "Save 1 decision" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("1 skill verified"));
    expect(bcms.calls.at(-1)!.body).toEqual({ decisions: [{ skillKey: "git", verifiedLevel: 0 }] });
  });
});
