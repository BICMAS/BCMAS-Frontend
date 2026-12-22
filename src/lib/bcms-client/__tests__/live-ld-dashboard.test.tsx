import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LiveLdDashboard } from "@/features/ld";
import type { InsightsGap, InsightsGaps, InsightsOverview } from "@/features/insights/services/live-insights";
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

const tile = (label: string) => screen.getByText(label).parentElement!;

describe("Live L&D dashboard", () => {
  it("shows capability, gaps and training from BCMS", async () => {
    signIn(["reports.view"]);
    const bcms = fakeBcms({ "GET /insights/overview": overview, "GET /insights/gaps": gaps, "GET /training-plan": plan });
    render(<LiveLdDashboard />);

    expect(await screen.findByText("74%")).toBeTruthy();
    expect(within(tile("Average capability match")).getByText("30 of 40 required skills verified")).toBeTruthy();
    expect(within(tile("Skills with a gap")).getByText("2")).toBeTruthy();
    expect(within(tile("Skills with a gap")).getByText("1 critical")).toBeTruthy();
    expect(within(tile("Training completed")).getByText("4")).toBeTruthy();
    expect(within(tile("Training allocated")).getByText("2")).toBeTruthy();

    // Largest gaps leave out skills without a gap.
    expect(screen.getByText("3 of 5 affected")).toBeTruthy();
    expect(screen.getByText("Critical gap")).toBeTruthy();
    expect(screen.getByText("Moderate gap")).toBeTruthy();
    expect(screen.queryByText("SQL")).toBeNull();

    // Departments with people, as they are now.
    const chart = screen.getByRole("table", { name: "Departmental Performance" });
    expect(within(chart).getByText("Eng")).toBeTruthy();
    expect(within(chart).getByText("55%")).toBeTruthy();
    expect(within(chart).queryByText("Leg")).toBeNull();
    expect(within(chart).queryByText("Change")).toBeNull();

    expect(screen.getByText("BCMS does not compare results between cycles yet.")).toBeTruthy();

    // Allocated training, without cancelled items.
    expect(screen.getByText("Shadow a senior negotiator")).toBeTruthy();
    expect(screen.getByText("Overdue")).toBeTruthy();
    expect(screen.getByText("Planned")).toBeTruthy();
    expect(screen.queryByText("Cara Obi")).toBeNull();

    expect(bcms.sent("GET", "/insights/gaps")[0]!.path).toBe("/insights/gaps?limit=50");
  });

  it("keeps the training when insights are not in the person's access", async () => {
    signIn(["learning.manage"]);
    const bcms = fakeBcms({ "GET /training-plan": plan });
    render(<LiveLdDashboard />);

    expect(await screen.findByText("Ana Diaz")).toBeTruthy();
    expect(within(tile("Average capability match")).getByText("—")).toBeTruthy();
    expect(screen.getAllByText("Your access role does not include organisation insights.")).toHaveLength(2);
    expect(bcms.sent("GET", "/insights/overview")).toHaveLength(0);
  });

  it("explains when the organisation's plan leaves insights out", async () => {
    signIn(["reports.view"]);
    const off = () => refuse(403, "FEATURE_NOT_ENABLED", "Your organisation's plan does not include Reports");
    fakeBcms({ "GET /insights/overview": off, "GET /insights/gaps": off, "GET /training-plan": plan });
    render(<LiveLdDashboard />);

    expect(await screen.findByText("Ana Diaz")).toBeTruthy();
    expect(screen.getAllByText("Your organisation's plan does not include Reports")).toHaveLength(2);
  });

  it("shows BCMS's problem when the training plan cannot load", async () => {
    signIn(["reports.view"]);
    fakeBcms({ "GET /insights/overview": overview, "GET /insights/gaps": gaps, "GET /training-plan": refuse(500, "INTERNAL_SERVER_ERROR", "Something broke") });
    render(<LiveLdDashboard />);

    expect((await screen.findByRole("alert")).textContent).toContain("Something broke");
  });
});
