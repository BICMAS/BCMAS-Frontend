import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LiveDevelopmentPlan, LiveLearningLibrary, LiveTeamMatrix, LiveTrainingPlan } from "@/features/ld";
import {
  duration,
  statusChoices,
  trainingStatus,
  type BcmsPlan,
  type BcmsPlanSummary,
  type BcmsResource,
  type BcmsTraining,
} from "@/features/ld/services/live-learning";
import { useSessionStore } from "@/stores/session-store";

import { fakeBcms, refuse, type Call } from "./fake-bcms";

vi.mock("next/navigation", () => ({ usePathname: () => "/learning", useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
afterEach(() => {
  vi.unstubAllGlobals();
  useSessionStore.setState((s) => ({ liveUser: null, user: { ...s.user, portal: "employee" } }));
});

const ME = "1a2b3c4d-5e6f-4a70-8b81-92a3b4c5d6e7";
const ANA = "2b3c4d5e-6f70-4b81-9c92-a3b4c5d6e7f8";
const RES = "3c4d5e6f-7081-4c92-8da3-b4c5d6e7f809";
const RES2 = "4d5e6f70-8192-4da3-9eb4-c5d6e7f8091a";
const TRAIN = "5e6f7081-92a3-4eb4-8fc5-d6e7f8091a2b";

const signIn = (o: { permissions?: string[]; employeeId?: string | null; portal?: string } = {}) =>
  useSessionStore.setState((s) => ({
    liveUser: { permissions: o.permissions ?? [], ...(o.employeeId === null ? {} : { employeeId: o.employeeId ?? ME }) } as never,
    user: { ...s.user, portal: (o.portal ?? "employee") as never },
  }));

const resource = (o: Partial<BcmsResource> = {}): BcmsResource => ({
  id: RES,
  title: "Cloud Security Fundamentals",
  provider: "Coursera",
  type: "course",
  url: "https://example.com/cloud",
  description: "Secure cloud workloads.",
  durationMinutes: 150,
  skills: [{ skillKey: "cloud-security", name: "Cloud Security" }],
  level: 3,
  isActive: true,
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-01T09:00:00.000Z",
  ...o,
});
const RESOURCES = { resources: [resource(), resource({ id: RES2, title: "Negotiation Mentoring", type: "mentoring", provider: "", url: null, durationMinutes: null, level: null, skills: [] })] };

const training = (o: Partial<BcmsTraining> = {}): BcmsTraining => ({
  id: TRAIN,
  employee: { id: ANA, name: "Ana Diaz" },
  resource: { id: RES, title: "Cloud Security Fundamentals", type: "course", url: null, provider: "Coursera" },
  title: "Cloud Security Fundamentals",
  skill: { skillKey: "cloud-security", name: "Cloud Security" },
  dueDate: "2026-11-30",
  overdue: true,
  status: "in_progress",
  notes: null,
  startedAt: "2026-11-02T09:00:00.000Z",
  completedAt: null,
  createdAt: "2026-11-01T09:00:00.000Z",
  canManage: true,
  canUpdateProgress: false,
  ...o,
});

const summary = (id: string, name: string, o: Partial<BcmsPlanSummary> = {}): BcmsPlanSummary => ({
  employee: { id, name, jobRole: { id: "r", title: "Platform Engineer" }, department: { id: "d", name: "Engineering" } },
  score: 72,
  gaps: 2,
  notAssessed: 0,
  goals: { active: 1, completed: 0 },
  training: { open: 0, completed: 0 },
  ...o,
});
const PLANS = { plans: [summary(ANA, "Ana Diaz", { training: { open: 1, completed: 0 } }), summary(ME, "Sam Okafor", { gaps: 3 })] };
const EMPTY_TRAINING = { training: [], summary: { assigned: 0, inProgress: 0, completed: 0, overdue: 0 } };

describe("Learning and Development Library from BCMS", () => {
  it("shows BCMS's resources by type, and lets an employee enrol", async () => {
    signIn();
    const bcms = fakeBcms({
      "GET /learning/resources": RESOURCES,
      "GET /training-plan": { training: [training({ employee: { id: ME, name: "Sam" }, resource: { id: RES2, title: "Negotiation Mentoring", type: "mentoring", url: null, provider: "" } })], summary: EMPTY_TRAINING.summary },
      "POST /training-plan": { training: training() },
    });
    render(<LiveLearningLibrary />);
    const card = (await screen.findByRole("link", { name: "Cloud Security Fundamentals" })).closest("article")!;
    expect(card.textContent).toContain("Courses · Coursera");
    expect(card.textContent).toContain("Cloud Security (L3)");
    expect(card.textContent).toContain("2 h 30 min · Level 3");
    expect(screen.getByRole("tab", { name: "Mentoring" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Register Asset" })).toBeNull();
    // Already enrolled in the mentoring.
    const mentoring = screen.getByText("Negotiation Mentoring").closest("article")!;
    expect((within(mentoring).getByRole("button", { name: "Enrolled" }) as HTMLButtonElement).disabled).toBe(true);

    await userEvent.click(within(card).getByRole("button", { name: "Enrol" }));
    await waitFor(() => expect(bcms.sent("POST", "/training-plan")).toHaveLength(1));
    expect(bcms.sent("POST", "/training-plan")[0]!.body).toEqual({ employeeId: ME, resourceId: RES });
    expect(bcms.sent("GET", "/training-plan")[0]!.path).toBe("/training-plan?mine=true");
  });

  it("has no Enrol for an account without an employee record", async () => {
    signIn({ employeeId: null });
    fakeBcms({ "GET /learning/resources": RESOURCES });
    render(<LiveLearningLibrary />);
    await screen.findByRole("link", { name: "Cloud Security Fundamentals" });
    expect(screen.queryByRole("button", { name: "Enrol" })).toBeNull();
  });

  it("lets a learning manager register a resource and move one to another type", async () => {
    signIn({ permissions: ["learning.manage"] });
    const bcms = fakeBcms({
      "GET /learning/resources": RESOURCES,
      "GET /training-plan": EMPTY_TRAINING,
      "POST /learning/resources": { resource: resource({ id: RES2 }) },
      [`PATCH /learning/resources/${RES}`]: { resource: resource({ type: "video" }) },
    });
    render(<LiveLearningLibrary />);
    await userEvent.click(await screen.findByRole("button", { name: "Register Asset" }));
    await userEvent.click(screen.getByRole("button", { name: "Register" }));
    expect(screen.getByText("Give the resource a title")).toBeTruthy();
    await userEvent.type(screen.getByLabelText("Title"), "Writing for Executives");
    await userEvent.selectOptions(screen.getByLabelText("Type"), "workshop");
    await userEvent.type(screen.getByLabelText("Provider"), "In-house");
    await userEvent.type(screen.getByLabelText("Link"), "https://intranet/writing");
    await userEvent.type(screen.getByLabelText("Length in minutes"), "90");
    await userEvent.click(screen.getByRole("button", { name: "Register" }));
    await waitFor(() => expect(bcms.sent("POST", "/learning/resources")).toHaveLength(1));
    expect(bcms.sent("POST", "/learning/resources")[0]!.body).toEqual({
      title: "Writing for Executives",
      type: "workshop",
      provider: "In-house",
      url: "https://intranet/writing",
      description: "",
      durationMinutes: 90,
    });

    await userEvent.selectOptions(screen.getAllByLabelText("Category")[0]!, "video");
    await waitFor(() => expect(bcms.sent("PATCH", `/learning/resources/${RES}`)[0]?.body).toEqual({ type: "video" }));
  });

  it("says why when the organisation's plan has no L&D Library", async () => {
    signIn();
    fakeBcms({ "GET /learning/resources": refuse(403, "FEATURE_NOT_ENABLED", "Your organisation's plan does not include the L&D Library"), "GET /training-plan": EMPTY_TRAINING });
    render(<LiveLearningLibrary />);
    expect(await screen.findByText(/does not include the L&D Library/)).toBeTruthy();
  });
});

describe("Training Plan from BCMS", () => {
  it("lists allocated training and the people still waiting for some", async () => {
    signIn({ permissions: ["learning.manage", "employees.view"] });
    fakeBcms({
      "GET /training-plan": { training: [training()], summary: EMPTY_TRAINING.summary },
      "GET /development-plans": PLANS,
      "GET /employees": { employees: [{ id: ANA, employeeCode: "EMP-002" }], total: 1, page: 1, pageSize: 200, summary: {} },
    });
    render(<LiveTrainingPlan />);
    const row = (await screen.findByText("Ana Diaz", { selector: "td" })).closest("tr")!;
    expect(row.textContent).toContain("EMP-002");
    expect(row.textContent).toContain("Engineering");
    expect(row.textContent).toContain("Platform Engineer");
    expect(row.textContent).toContain("Cloud Security");
    expect(row.textContent).toContain("Course");
    expect(row.textContent).toContain("Coursera");
    expect(row.textContent).toContain("Due 30 Nov 2026");
    expect(within(row).getByText("Overdue")).toBeTruthy();

    const waiting = screen.getByText("Sam Okafor", { selector: "td" }).closest("tr")!;
    expect(waiting.textContent).toContain("3 skill gaps");
    expect(within(waiting).getByText("Awaiting allocation")).toBeTruthy();
    expect(within(waiting).getByRole("button", { name: "Allocate" })).toBeTruthy();
  });

  it("allocates training from the library or with a title", async () => {
    signIn({ permissions: ["learning.manage"] });
    const bcms = fakeBcms({
      "GET /training-plan": EMPTY_TRAINING,
      "GET /development-plans": PLANS,
      "GET /learning/resources": RESOURCES,
      "POST /training-plan": { training: training() },
    });
    render(<LiveTrainingPlan />);
    const waiting = (await screen.findByText("Sam Okafor", { selector: "td" })).closest("tr")!;
    await userEvent.click(within(waiting).getByRole("button", { name: "Allocate" }));
    expect((screen.getByLabelText("Employee") as HTMLSelectElement).value).toBe(ME);
    await userEvent.click(screen.getByRole("button", { name: "Allocate" }));
    expect(screen.getByText("Choose a resource or give the training a title")).toBeTruthy();
    await userEvent.type(screen.getByLabelText("Training title"), "Shadow the on-call lead");
    await userEvent.type(screen.getByLabelText("Due date"), "2027-02-28");
    await userEvent.click(screen.getByRole("button", { name: "Allocate" }));
    await waitFor(() => expect(bcms.sent("POST", "/training-plan")).toHaveLength(1));
    expect(bcms.sent("POST", "/training-plan")[0]!.body).toEqual({ employeeId: ME, title: "Shadow the on-call lead", dueDate: "2027-02-28" });

    await userEvent.click(screen.getByRole("button", { name: "Allocate Training" }));
    await userEvent.selectOptions(screen.getByLabelText("Employee"), ANA);
    await waitFor(() => expect(screen.getByRole("option", { name: "Cloud Security Fundamentals" })).toBeTruthy());
    await userEvent.selectOptions(screen.getByLabelText("Learning resource"), RES);
    expect(screen.queryByLabelText("Training title")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Allocate" }));
    await waitFor(() => expect(bcms.sent("POST", "/training-plan")).toHaveLength(2));
    expect(bcms.sent("POST", "/training-plan")[1]!.body).toEqual({ employeeId: ANA, resourceId: RES });
  });

  it("changes a row's status within what BCMS allows", async () => {
    signIn({ permissions: [] });
    const bcms = fakeBcms({
      "GET /training-plan": { training: [training({ canManage: false, canUpdateProgress: true, status: "assigned", overdue: false })], summary: EMPTY_TRAINING.summary },
      "GET /development-plans": { plans: [] },
      [`PATCH /training-plan/${TRAIN}`]: (call: Call) => ({ training: training({ status: (call.body as { status: BcmsTraining["status"] }).status }) }),
    });
    render(<LiveTrainingPlan />);
    const picker = (await screen.findByLabelText("Status of Cloud Security Fundamentals for Ana Diaz")) as HTMLSelectElement;
    expect([...picker.options].map((o) => o.textContent)).toEqual(["Planned", "In Progress", "Completed"]);
    expect(screen.queryByRole("button", { name: "Allocate Training" })).toBeNull();
    await userEvent.selectOptions(picker, "completed");
    await waitFor(() => expect(bcms.sent("PATCH", `/training-plan/${TRAIN}`)[0]?.body).toEqual({ status: "completed" }));
  });
});

const plan = (o: Partial<BcmsPlan> = {}): BcmsPlan => ({
  employee: summary(ANA, "Ana Diaz").employee,
  score: 72,
  gaps: 2,
  notAssessed: 0,
  skills: [
    { skillKey: "cloud-security", name: "Cloud Security", category: null, requiredLevel: 4, selfAssessedLevel: 3, verifiedLevel: 2, gap: 2, status: "gap" },
    { skillKey: "terraform", name: "Terraform", category: null, requiredLevel: 3, selfAssessedLevel: 3, verifiedLevel: 3, gap: 0, status: "met" },
  ],
  priorities: [{ skillKey: "cloud-security", name: "Cloud Security", requiredLevel: 4, verifiedLevel: 2, gap: 2, reason: "2 level(s) below required" }],
  goals: [{ id: "g", title: "Lead an architecture review", skill: null, status: "active", progress: 40, dueDate: "2027-03-31" }],
  training: [training()],
  suggestedResources: [resource({ id: RES2, title: "Cloud Security Deep Dive" })],
  ...o,
});

describe("Development plan and Team Matrix from BCMS", () => {
  it("shows an employee's development plan", async () => {
    fakeBcms({ [`GET /development-plans/${ANA}`]: { plan: plan() } });
    render(<LiveDevelopmentPlan employeeId={ANA} />);
    expect(await screen.findByRole("heading", { name: "Development Plan" })).toBeTruthy();
    expect(screen.getByText("Platform Engineer · Engineering. Capability match 72%.")).toBeTruthy();
    expect(screen.getByText(/verified L2, required L4. 2 level\(s\) below required./)).toBeTruthy();
    expect(screen.getByText(/Lead an architecture review · 40% · due 31 Mar 2027/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cloud Security Deep Dive" })).toBeTruthy();
    expect(screen.getByText(/Cloud Security Fundamentals · Overdue · Due 30 Nov 2026/)).toBeTruthy();
    expect(screen.queryByText("Execution & Evidence")).toBeNull();
  });

  it("says when the plan isn't there", async () => {
    fakeBcms({ [`GET /development-plans/${ANA}`]: refuse(404, "NOT_FOUND", "Employee not found") });
    render(<LiveDevelopmentPlan employeeId={ANA} />);
    expect(await screen.findByText("This growth pathway is not in the current plans.")).toBeTruthy();
  });

  it("maps each person's levels against the skills with the most gaps", async () => {
    fakeBcms({
      "GET /development-plans": { plans: [summary(ANA, "Ana Diaz")] },
      [`GET /development-plans/${ANA}`]: { plan: plan() },
    });
    render(<LiveTeamMatrix />);
    const row = (await screen.findByRole("link", { name: /Ana Diaz/ })).closest("tr")!;
    expect(screen.getByRole("link", { name: /Ana Diaz/ }).getAttribute("href")).toBe(`/growth/${ANA}`);
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers).toEqual(["Employees", "Cloud Security", "Terraform", "Readiness"]);
    expect(row.textContent).toContain("L2");
    expect(row.textContent).toContain("L3");
    expect(row.textContent).toContain("72%");
    expect(screen.queryByRole("button", { name: "Bulk Assign Learning" })).toBeNull();
  });
});

describe("Learning helpers", () => {
  it("labels status, length and allowed changes", () => {
    expect(trainingStatus({ status: "assigned", overdue: false })).toBe("Planned");
    expect(trainingStatus({ status: "in_progress", overdue: true })).toBe("Overdue");
    expect(trainingStatus({ status: "completed", overdue: false })).toBe("Completed");
    expect(trainingStatus({ status: "cancelled", overdue: false })).toBe("Cancelled");
    expect(duration(45)).toBe("45 min");
    expect(duration(120)).toBe("2 h");
    expect(duration(null)).toBe("");
    expect(statusChoices({ status: "assigned", canManage: false, canUpdateProgress: true })).toEqual(["in_progress", "completed"]);
    expect(statusChoices({ status: "cancelled", canManage: false, canUpdateProgress: true })).toEqual([]);
    expect(statusChoices({ status: "assigned", canManage: false, canUpdateProgress: false })).toEqual([]);
  });
});
