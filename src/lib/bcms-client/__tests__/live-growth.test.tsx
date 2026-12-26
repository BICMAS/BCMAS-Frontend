import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LiveGoal, LiveGrowthHub, LiveProgress } from "@/features/me";
import {
  gainsThisYear,
  goalDueLabel,
  timelineFromBcms,
  type BcmsEvidence,
  type BcmsGoal,
  type BcmsTimelineEvent,
} from "@/features/me/services/live-growth";

import { fakeBcms, refuse, type Call } from "./fake-bcms";

const push = vi.fn();
vi.mock("next/navigation", () => ({ usePathname: () => "/me/growth", useRouter: () => ({ push, refresh: vi.fn() }) }));
afterEach(() => {
  vi.unstubAllGlobals();
  push.mockReset();
});

const GOAL = "1a2b3c4d-5e6f-4a70-8b81-92a3b4c5d6e7";
const DONE = "2b3c4d5e-6f70-4b81-9c92-a3b4c5d6e7f8";
const EVIDENCE = "3c4d5e6f-7081-4c92-8da3-b4c5d6e7f809";
const FILE = "4d5e6f70-8192-4da3-9eb4-c5d6e7f8091a";
const ASSESSMENT = "5e6f7081-92a3-4eb4-8fc5-d6e7f8091a2b";
const year = new Date().getUTCFullYear();

const goal = (o: Partial<BcmsGoal> = {}): BcmsGoal => ({
  id: GOAL,
  title: "Lead an architecture review",
  description: "Run one review end to end with the platform team.",
  skill: { skillKey: "cloud-architecture", name: "Cloud Architecture" },
  targetLevel: 4,
  dueDate: `${year + 1}-03-31`,
  overdue: false,
  status: "active",
  progress: 40,
  progressNote: null,
  completedAt: null,
  createdAt: `${year}-01-10T09:00:00.000Z`,
  updatedAt: `${year}-01-10T09:00:00.000Z`,
  evidenceCount: 1,
  currentLevel: { selfAssessed: 3, verified: null },
  ...o,
});

const evidence = (o: Partial<BcmsEvidence> = {}): BcmsEvidence => ({
  id: EVIDENCE,
  title: "Review notes for payments",
  kind: "work",
  notes: "",
  workDate: null,
  goal: { id: GOAL, title: "Lead an architecture review" },
  skill: null,
  files: [{ id: FILE, fileName: "review.pdf", mimeType: "application/pdf", size: 2048, url: "" }],
  createdAt: `${year}-02-01T09:00:00.000Z`,
  ...o,
});

const EVENTS: BcmsTimelineEvent[] = [
  { type: "evidence_added", at: `${year}-02-01T09:00:00.000Z`, title: "Evidence added: Review notes for payments", evidenceId: EVIDENCE },
  { type: "skill_verified", at: `${year}-01-20T09:00:00.000Z`, title: "Cloud Security verified at level 3", skill: { skillKey: "cloud-security", name: "Cloud Security" }, level: 3 },
  { type: "results_released", at: `${year}-01-15T09:00:00.000Z`, title: "Results released: Annual Review", assessmentId: ASSESSMENT },
  { type: "goal_completed", at: `${year - 1}-12-01T09:00:00.000Z`, title: "Goal completed: Learn Terraform", goalId: DONE },
];

const GOALS = {
  goals: [goal(), goal({ id: DONE, title: "Learn Terraform", skill: null, targetLevel: null, dueDate: null, status: "completed", progress: 100, currentLevel: null })],
  summary: { active: 1, completed: 1, averageProgress: 40 },
};

describe("Growth Hub from BCMS", () => {
  it("shows the line manager's review of each piece of evidence, with their note", async () => {
    const at = `${year}-02-02T09:00:00.000Z`;
    fakeBcms({
      "GET /me/goals": GOALS,
      "GET /me/evidence": {
        evidence: [
          evidence({ review: { status: "accepted", note: null, reviewer: { id: "m1", name: "Hana Malik" }, at } }),
          evidence({ id: FILE, title: "Draft runbook", review: { status: "needs_more", note: "Add the rollback steps.", reviewer: { id: "m1", name: "Hana Malik" }, at } }),
        ],
      },
      "GET /me/timeline": { events: EVENTS },
    });
    render(<LiveGrowthHub />);
    const locker = (await screen.findByText("My Evidence Locker")).closest("section")!;
    expect(within(locker).getByText("Accepted")).toBeTruthy();
    expect(within(locker).getByText("More Needed")).toBeTruthy();
    expect(within(locker).getByText("Your manager: Add the rollback steps.")).toBeTruthy();
  });

  it("shows the employee's goals, evidence locker and verified skills", async () => {
    fakeBcms({ "GET /me/goals": GOALS, "GET /me/evidence": { evidence: [evidence()] }, "GET /me/timeline": { events: EVENTS } });
    render(<LiveGrowthHub />);

    const card = (await screen.findByText("Lead an architecture review", { selector: "h2" })).closest("a")!;
    expect(card.getAttribute("href")).toBe(`/me/growth/${GOAL}`);
    expect(card.textContent).toContain("Cloud Architecture");
    expect(card.textContent).toContain(`Due 31 Mar ${year + 1}`);
    expect(card.textContent).toContain("L3");
    expect(card.textContent).toContain("L4");

    const done = screen.getByText("Learn Terraform", { selector: "h2" }).closest("a")!;
    expect(done.textContent).toContain("Development goal");
    expect(done.textContent).toContain("Completed");
    expect(done.textContent).toContain("—");

    const locker = screen.getByText("My Evidence Locker").closest("section")!;
    expect(within(locker).getByText(/Linked to: Lead an architecture review/)).toBeTruthy();
    // The line manager hasn't reviewed it yet.
    expect(within(locker).getByText("Awaiting Review")).toBeTruthy();

    expect(screen.getByText("40%")).toBeTruthy();
    expect(screen.getByText("1 skill verified")).toBeTruthy();
    const gains = screen.getByText("Capability Gains").closest("div")!;
    expect(within(gains).getByText("Cloud Security")).toBeTruthy();
    expect(within(gains).getByText("Verified L3")).toBeTruthy();
  });

  it("creates a goal in BCMS and opens it", async () => {
    const NEW = "6f708192-a3b4-4c5d-9e6f-708192a3b4c5";
    const bcms = fakeBcms({
      "GET /me/goals": GOALS,
      "GET /me/evidence": { evidence: [] },
      "GET /me/timeline": { events: [] },
      "POST /me/goals": { goal: goal({ id: NEW, title: "Mentor a graduate" }) },
    });
    render(<LiveGrowthHub />);
    await userEvent.click(await screen.findByRole("button", { name: "+ New Development Goal" }));
    await userEvent.type(screen.getByLabelText("Goal title"), "Mentor a graduate");
    await userEvent.click(screen.getByRole("button", { name: "Save goal" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/me/growth/${NEW}`));
    expect(bcms.sent("POST", "/me/goals")[0]!.body).toEqual({ title: "Mentor a graduate" });
    expect(screen.getByText("Add evidence to your goals to build towards verification.")).toBeTruthy();
  });

  it("downloads a piece of evidence's files", async () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:x"), revokeObjectURL: vi.fn() }));
    const bcms = fakeBcms({
      "GET /me/goals": GOALS,
      "GET /me/evidence": { evidence: [evidence()] },
      "GET /me/timeline": { events: [] },
      [`GET /me/evidence/${EVIDENCE}/files/${FILE}`]: () => new Response("pdf"),
    });
    render(<LiveGrowthHub />);
    await userEvent.click(await screen.findByRole("button", { name: "Review notes for payments" }));
    await waitFor(() => expect(bcms.sent("GET", `/me/evidence/${EVIDENCE}/files/${FILE}`)).toHaveLength(1));
  });

  it("says why when the account has no employee record", async () => {
    const noRecord = () => refuse(422, "NO_EMPLOYEE_RECORD", "Your account is not linked to an employee record");
    fakeBcms({ "GET /me/goals": noRecord, "GET /me/evidence": noRecord, "GET /me/timeline": noRecord });
    render(<LiveGrowthHub />);
    expect(await screen.findByText("Your account is not linked to an employee record")).toBeTruthy();
  });
});

describe("A goal from BCMS", () => {
  it("shows the goal and its evidence, without the sample's learning activity", async () => {
    fakeBcms({ [`GET /me/goals/${GOAL}`]: { goal: goal({ evidence: [evidence()] }) } });
    render(<LiveGoal goalId={GOAL} />);
    expect(await screen.findByRole("heading", { name: "Lead an architecture review" })).toBeTruthy();
    expect(screen.getByText(`Cloud Architecture · Due 31 Mar ${year + 1}`)).toBeTruthy();
    expect(screen.getByText("Run one review end to end with the platform team.")).toBeTruthy();
    expect(screen.getByText("40% Comp.")).toBeTruthy();
    expect(screen.queryByText("Learning Activity")).toBeNull();
    expect(screen.queryByRole("button", { name: "Resume Learning" })).toBeNull();
    const practice = screen.getByText("Workplace Practice").closest("section")!;
    expect(within(practice).getByText("1")).toBeTruthy();
    expect(within(practice).getByText("Review notes for payments")).toBeTruthy();
  });

  it("saves progress, completes the goal and reopens it", async () => {
    const bcms = fakeBcms({
      [`GET /me/goals/${GOAL}`]: { goal: goal() },
      [`PATCH /me/goals/${GOAL}`]: (call: Call) => {
        const body = call.body as { progress?: number; status?: string };
        if (body.status === "completed") return { goal: goal({ status: "completed", progress: 100, updatedAt: "2" }) };
        if (body.status === "active") return { goal: goal({ status: "active", progress: 100, updatedAt: "3" }) };
        return { goal: goal({ progress: body.progress, updatedAt: "1" }) };
      },
    });
    render(<LiveGoal goalId={GOAL} />);
    const input = await screen.findByLabelText("Progress (%)");
    await userEvent.clear(input);
    await userEvent.type(input, "60");
    await userEvent.click(screen.getByRole("button", { name: "Save progress" }));
    expect(await screen.findByText("60% Comp.")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Mark complete" }));
    expect(await screen.findByText("Cloud Architecture · Completed")).toBeTruthy();
    expect((screen.getByLabelText("Progress (%)") as HTMLInputElement).disabled).toBe(true);

    await userEvent.click(screen.getByRole("button", { name: "Reopen goal" }));
    expect(await screen.findByRole("button", { name: "Mark complete" })).toBeTruthy();
    expect(bcms.sent("PATCH", `/me/goals/${GOAL}`).map((c) => c.body)).toEqual([{ progress: 60 }, { status: "completed" }, { status: "active" }]);
  });

  it("says the goal wasn't found", async () => {
    fakeBcms({ [`GET /me/goals/${GOAL}`]: refuse(404, "NOT_FOUND", "Goal not found") });
    render(<LiveGoal goalId={GOAL} />);
    expect(await screen.findByRole("heading", { name: "Goal not found" })).toBeTruthy();
  });
});

describe("Submit Evidence and the Growth Journey from BCMS", () => {
  it("shows the timeline with links", async () => {
    fakeBcms({ "GET /me/goals": { goals: [goal()], summary: GOALS.summary }, "GET /me/timeline": { events: EVENTS } });
    render(<LiveProgress />);
    const journey = (await screen.findByText("Your Growth Journey")).closest("section")!;
    expect(within(journey).getByText("Evidence added: Review notes for payments")).toBeTruthy();
    expect(within(journey).getByRole("link", { name: /Cloud Security verified at level 3/ }).getAttribute("href")).toBe("/me/skills");
    expect(within(journey).getByRole("link", { name: /Results released: Annual Review/ }).getAttribute("href")).toBe(`/me/assessments/${ASSESSMENT}/results`);
    expect(within(journey).getByRole("link", { name: /Goal completed: Learn Terraform/ }).getAttribute("href")).toBe(`/me/growth/${DONE}`);
  });

  it("adds evidence for a goal to the employee's locker", async () => {
    const bcms = fakeBcms({
      "GET /me/goals": { goals: [goal()], summary: GOALS.summary },
      "GET /me/timeline": { events: [] },
      "POST /me/evidence": { evidence: evidence() },
    });
    const { container } = render(<LiveProgress />);
    await screen.findByText("Your Growth Journey");
    await userEvent.type(screen.getByPlaceholderText(/AI governance policy draft/), "Review notes for payments");
    await userEvent.upload(container.querySelector('input[type="file"]') as HTMLInputElement, new File(["pdf"], "review.pdf", { type: "application/pdf" }));
    await userEvent.type(screen.getByPlaceholderText("What did this evidence demonstrate?"), "Led the review.");
    await userEvent.click(screen.getByRole("button", { name: "Submit Evidence" }));

    await waitFor(() => expect(bcms.sent("POST", "/me/evidence")).toHaveLength(1));
    const body = bcms.sent("POST", "/me/evidence")[0]!.body as FormData;
    expect(body.get("title")).toBe("Review notes for payments");
    expect(body.get("kind")).toBe("work");
    expect(body.get("notes")).toBe("Led the review.");
    expect(body.get("goalId")).toBe(GOAL);
    expect((body.get("files") as File).name).toBe("review.pdf");
    await waitFor(() => expect(bcms.sent("GET", "/me/timeline")).toHaveLength(2));
  });

  it("offers no goal when the employee has none", async () => {
    fakeBcms({ "GET /me/goals": { goals: [], summary: { active: 0, completed: 0, averageProgress: null } }, "GET /me/timeline": { events: [] } });
    render(<LiveProgress />);
    expect(await screen.findByRole("option", { name: "No development goal" })).toBeTruthy();
    expect(screen.queryByText("My capability assessment")).toBeNull();
  });
});

describe("Growth helpers", () => {
  it("labels a goal's due date", () => {
    expect(goalDueLabel({ status: "active", dueDate: "2027-03-31", overdue: false })).toBe("Due 31 Mar 2027");
    expect(goalDueLabel({ status: "active", dueDate: "2026-01-31", overdue: true })).toBe("Overdue since 31 Jan 2026");
    expect(goalDueLabel({ status: "active", dueDate: null, overdue: false })).toBe("No due date");
    expect(goalDueLabel({ status: "completed", dueDate: "2027-03-31", overdue: false })).toBe("Completed");
  });

  it("marks the newest timeline event and keeps only this year's gains, once per skill", () => {
    const events = timelineFromBcms(EVENTS);
    expect(events[0]!.active).toBe(true);
    expect(events[1]!.active).toBeUndefined();
    expect(events[0]!.href).toBeUndefined();
    const again: BcmsTimelineEvent = { ...EVENTS[1]!, at: `${year}-01-05T09:00:00.000Z`, level: 2 };
    expect(gainsThisYear([...EVENTS, again], new Date())).toEqual([{ name: "Cloud Security", level: 3 }]);
  });
});
