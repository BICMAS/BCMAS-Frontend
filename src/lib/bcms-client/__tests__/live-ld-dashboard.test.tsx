import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LiveLdDashboard } from "@/features/ld";
import type { InsightsCycles, InsightsGap, InsightsGaps, InsightsOverview } from "@/features/insights/services/live-insights";
import type { BcmsTraining, BcmsTrainingList } from "@/features/ld/services/live-learning";
import { useSessionStore } from "@/stores/session-store";

import { fakeBcms, refuse } from "./fake-bcms";

vi.mock("next/navigation", () => ({ usePathname: () => "/ld", useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
afterEach(() => {
  vi.unstubAllGlobals();
  useSessionStore.setState({ liveUser: null });
});

const PERIOD = { from: "2025-12-22", to: "2026-12-21" };

function signIn(permissions: string[]) {
  useSessionStore.setState({ liveUser: { permissions, employeeId: "0f1e2d3c-4b5a-4968-8776-655443322110" } as never });
}

const department = (name: string, people: number, capabilityScore: number | null) => ({
  id: `${name}-id`,
  name,
  shortName: name.slice(0, 3),
  people,
  capabilityScore,
  health: "healthy" as const,
  coverage: 90,
  skillsBelowRequired: 3,
  assessmentCompletion: 75,
});

const overview: InsightsOverview = {
  period: PERIOD,
  capabilityScore: 74,
  people: 9,
  skillsRequired: 40,
  skillsVerified: 30,
  coverage: 75,
  atOrAboveRequired: 62,
  assessmentCompletion: { total: 10, submitted: 8, released: 6, rate: 80 },
  trend: [],
  departments: [department("Engineering", 4, 82), department("Operations", 5, 55), department("Legal", 0, null)],
};

const gap = (o: Partial<InsightsGap>): InsightsGap => ({
  skillKey: "name:cloud security",
  name: "Cloud Security",
  category: "technical",
  people: 6,
  assessed: 5,
  belowRequired: 3,
  notAssessed: 1,
  averageRequired: 4,
  averageVerified: 1.8,
  averageGap: 2.2,
  ...o,
});

const gaps: InsightsGaps = {
  period: PERIOD,
  largestGaps: [gap({}), gap({ skillKey: "name:negotiation", name: "Negotiation", belowRequired: 1, assessed: 4, averageGap: 0.5 }), gap({ skillKey: "name:sql", name: "SQL", averageGap: 0 })],
  distribution: { verified: [], selfAssessed: [], required: [] },
  byCategory: [],
};

const training = (o: Partial<BcmsTraining>): BcmsTraining => ({
  id: "1a2b3c4d-5e6f-4a70-8b81-92a3b4c5d6e7",
  employee: { id: "a", name: "Ana Diaz" },
  resource: { id: "r", title: "Cloud Security Fundamentals", type: "course", url: null, provider: "Coursera" },
  title: "Cloud Security Fundamentals",
  skill: { skillKey: "name:cloud security", name: "Cloud Security" },
  dueDate: "2026-11-30",
  overdue: true,
  status: "in_progress",
  notes: null,
  startedAt: null,
  completedAt: null,
  createdAt: "2026-11-01T09:00:00.000Z",
  canManage: true,
  canUpdateProgress: false,
  ...o,
});

const plan: BcmsTrainingList = {
  training: [
    training({}),
    training({ id: "2", employee: { id: "b", name: "Ben Ade" }, resource: null, title: "Shadow a senior negotiator", skill: null, overdue: false, status: "assigned" }),
    training({ id: "3", employee: { id: "c", name: "Cara Obi" }, status: "cancelled", overdue: false }),
  ],
  summary: { assigned: 1, inProgress: 1, completed: 4, overdue: 1 },
};

const cycleDepartment = (name: string, capabilityScore: number | null, o: { parentId?: string | null; people?: number } = {}) => ({
  id: `${name}-id`,
  name,
  shortName: name.slice(0, 3),
  parentId: o.parentId ?? null,
  level: o.parentId ? 2 : 1,
  people: o.people ?? 3,
  capabilityScore,
});

const cycle = (name: string, eng: number | null, ops: number | null, requirementsChanged = false): InsightsCycles["cycles"][number] => ({
  id: `${name}-id`,
  name,
  endsOn: "2026-06-30",
  people: 8,
  capabilityScore: 70,
  requirementsChanged,
  changedRequirements: requirementsChanged ? 2 : 0,
  departments: [
    cycleDepartment("Engineering", eng),
    cycleDepartment("Networks", 90, { parentId: "Engineering-id" }),
    cycleDepartment("Operations", ops),
    cycleDepartment("Legal", null, { people: 0 }),
  ],
});

const cycles: InsightsCycles = {
  cycles: [cycle("2026 C1", 70, 50), cycle("2026 C2", 82, 55, true)],
  improvements: {
    compared: 6,
    gapsClosed: 3,
    list: [
      {
        employee: { id: "a", name: "Ana Diaz" },
        skill: { skillKey: "name:cloud security", name: "Cloud Security" },
        from: 2,
        to: 4,
        requiredLevel: 4,
        fromCycle: "2026 C1",
        toCycle: "2026 C2",
      },
    ],
  },
};

const tile = (label: string) => screen.getByText(label).parentElement!;

describe("Live L&D dashboard", () => {
  it("shows capability, gaps, cycles and training from BCMS", async () => {
    signIn(["reports.view"]);
    const bcms = fakeBcms({ "GET /insights/overview": overview, "GET /insights/gaps": gaps, "GET /insights/cycles": cycles, "GET /training-plan": plan });
    render(<LiveLdDashboard />);

    expect(await screen.findByText("74%")).toBeTruthy();
    expect(within(tile("Average capability match")).getByText("30 of 40 required skills verified")).toBeTruthy();
    expect(within(tile("Skills with a gap")).getByText("2")).toBeTruthy();
    expect(within(tile("Skills with a gap")).getByText("1 critical")).toBeTruthy();
    expect(within(tile("Gaps closed")).getByText("3")).toBeTruthy();
    expect(within(tile("Gaps closed")).getByText("6 compared with their last cycle")).toBeTruthy();
    expect(within(tile("Training allocated")).getByText("2")).toBeTruthy();
    expect(within(tile("Training allocated")).getByText("1 in progress, 4 completed")).toBeTruthy();

    // Largest gaps leave out skills without a gap.
    expect(screen.getByText("3 of 5 affected")).toBeTruthy();
    expect(screen.getByText("Critical gap")).toBeTruthy();
    expect(screen.getByText("Moderate gap")).toBeTruthy();
    expect(screen.queryByText("SQL")).toBeNull();

    // Top-level departments with results, by cycle; sub-departments are included in their figures.
    const chart = screen.getByRole("table", { name: "Departmental Performance by Cycle" });
    expect(within(chart).getByText("2026 C1")).toBeTruthy();
    expect(within(chart).getByText("2026 C2")).toBeTruthy();
    const eng = within(chart).getByText("Eng").closest("tr")!;
    expect(within(eng).getByText("70%")).toBeTruthy();
    expect(within(eng).getByText("82%")).toBeTruthy();
    expect(within(eng).getByText("+12 pts")).toBeTruthy();
    expect(within(chart).queryByText("Net")).toBeNull();
    expect(within(chart).queryByText("Leg")).toBeNull();
    expect(screen.getByText(/Required levels changed for some people in 2026 C2\./)).toBeTruthy();

    // Verified improvements between each person's last two cycles.
    expect(screen.getByText(/Cloud Security, Level 2 to 4/)).toBeTruthy();

    // Allocated training, without cancelled items.
    expect(screen.getByText("Shadow a senior negotiator")).toBeTruthy();
    expect(screen.getByText("Overdue")).toBeTruthy();
    expect(screen.getByText("Planned")).toBeTruthy();
    expect(screen.queryByText("Cara Obi")).toBeNull();

    expect(bcms.sent("GET", "/insights/gaps")[0]!.path).toBe("/insights/gaps?limit=50");
    expect(bcms.sent("GET", "/insights/cycles")[0]!.path).toBe("/insights/cycles?limit=3");
  });

  it("keeps the training when insights are not in the person's access", async () => {
    signIn(["learning.manage"]);
    const bcms = fakeBcms({ "GET /training-plan": plan });
    render(<LiveLdDashboard />);

    expect(await screen.findByText("Ana Diaz")).toBeTruthy();
    expect(within(tile("Average capability match")).getByText("—")).toBeTruthy();
    expect(within(tile("Gaps closed")).getByText("—")).toBeTruthy();
    expect(screen.getAllByText("Your access role does not include organisation insights.")).toHaveLength(3);
    expect(bcms.sent("GET", "/insights/overview")).toHaveLength(0);
  });

  it("explains when the organisation's plan leaves insights out", async () => {
    signIn(["reports.view"]);
    const off = () => refuse(403, "FEATURE_NOT_ENABLED", "Your organisation's plan does not include Reports");
    fakeBcms({ "GET /insights/overview": off, "GET /insights/gaps": off, "GET /insights/cycles": off, "GET /training-plan": plan });
    render(<LiveLdDashboard />);

    expect(await screen.findByText("Ana Diaz")).toBeTruthy();
    expect(screen.getAllByText("Your organisation's plan does not include Reports")).toHaveLength(3);
  });

  it("shows BCMS's problem when the training plan cannot load", async () => {
    signIn(["reports.view"]);
    fakeBcms({
      "GET /insights/overview": overview,
      "GET /insights/gaps": gaps,
      "GET /insights/cycles": cycles,
      "GET /training-plan": refuse(500, "INTERNAL_SERVER_ERROR", "Something broke"),
    });
    render(<LiveLdDashboard />);

    expect((await screen.findByRole("alert")).textContent).toContain("Something broke");
  });

  it("says so when there are no released results in a cycle yet", async () => {
    signIn(["reports.view"]);
    fakeBcms({
      "GET /insights/overview": overview,
      "GET /insights/gaps": gaps,
      "GET /insights/cycles": { cycles: [], improvements: { compared: 0, gapsClosed: 0, list: [] } },
      "GET /training-plan": plan,
    });
    render(<LiveLdDashboard />);

    expect(await screen.findByText("No released results yet.")).toBeTruthy();
    expect(within(tile("Gaps closed")).getByText("—")).toBeTruthy();
    expect(screen.getByText("Shown when someone has released results in two cycles.")).toBeTruthy();
  });
});
