import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LiveExecutiveInsights, LiveGapAnalysis, LiveLearningReport } from "@/features/insights";
import { learningReport } from "@/features/insights/components/live-insights";
import {
  belowRequired,
  gapPriority,
  metPct,
  periodChoices,
  periodLabel,
  type InsightsGap,
  type InsightsGaps,
  type InsightsLearning,
  type InsightsOverview,
} from "@/features/insights/services/live-insights";
import { useSessionStore } from "@/stores/session-store";

import { fakeBcms, refuse } from "./fake-bcms";

vi.mock("next/navigation", () => ({ usePathname: () => "/insights", useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
afterEach(() => {
  vi.unstubAllGlobals();
  useSessionStore.setState((s) => ({ liveUser: null, user: { ...s.user, portal: "employee" } }));
});

const ENG = "1a2b3c4d-5e6f-4a70-8b81-92a3b4c5d6e7";
const OPS = "2b3c4d5e-6f70-4b81-9c92-a3b4c5d6e7f8";
const PERIOD = { from: "2025-12-22", to: "2026-12-21" };

const department = (id: string, name: string, o: Partial<InsightsOverview["departments"][number]> = {}) => ({
  id,
  name,
  shortName: name.slice(0, 3),
  people: 4,
  capabilityScore: 82,
  health: "healthy" as const,
  coverage: 90,
  skillsBelowRequired: 3,
  assessmentCompletion: 75,
  ...o,
});

const overview = (o: Partial<InsightsOverview> = {}): InsightsOverview => ({
  period: PERIOD,
  capabilityScore: 74,
  people: 9,
  skillsRequired: 40,
  skillsVerified: 30,
  coverage: 75,
  atOrAboveRequired: 62,
  assessmentCompletion: { total: 10, submitted: 8, released: 6, rate: 80 },
  trend: [
    { month: "2026-11", label: "Nov 2026", verifications: 4, averageVerifiedLevel: 3.5, assessmentsSubmitted: 2, trainingCompleted: 1 },
    { month: "2026-12", label: "Dec 2026", verifications: 0, averageVerifiedLevel: null, assessmentsSubmitted: 0, trainingCompleted: 0 },
  ],
  departments: [
    department(ENG, "Engineering"),
    department(OPS, "Operations", { people: 5, capabilityScore: 55, health: "at_risk" }),
    department("3c4d5e6f-7081-4c92-8da3-b4c5d6e7f809", "Legal", { people: 0, capabilityScore: null, health: "no_data" }),
  ],
  ...o,
});

const gap = (o: Partial<InsightsGap> = {}): InsightsGap => ({
  skillKey: "cloud-security",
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

const gaps = (o: Partial<InsightsGaps> = {}): InsightsGaps => ({
  period: PERIOD,
  largestGaps: [gap(), gap({ skillKey: "negotiation", name: "Negotiation", category: "behavioural", assessed: 4, belowRequired: 1, averageGap: 1 })],
  distribution: {
    verified: [0, 1, 2, 3, 4, 5, 6, 7].map((level) => ({ level, count: level === 3 ? 6 : level === 4 ? 2 : 0 })),
    selfAssessed: [],
    required: [],
  },
  byCategory: [
    { category: "technical", assessed: 10, belowRequired: 5, averageGap: 1.4 },
    { category: "behavioural", assessed: 8, belowRequired: 1, averageGap: 0.3 },
  ],
  ...o,
});

const learning = (o: Partial<InsightsLearning> = {}): InsightsLearning => ({
  period: PERIOD,
  training: { assigned: 12, completed: 9, inProgress: 2, overdue: 1, completionRate: 75 },
  trainedVsUntrained: { trained: { people: 10, verified: 8, atRequired: 88 }, untrained: { people: 30, verified: 20, atRequired: 55 } },
  bySkill: [{ skillKey: "cloud-security", name: "Cloud Security", trainingCompleted: 3, trained: { people: 3, verified: 3, atRequired: 100 }, untrained: { people: 3, verified: 2, atRequired: 50 } }],
  topResources: [{ id: "r1", title: "Cloud Security Fundamentals", completions: 5 }],
  ...o,
});

const DEPARTMENTS = { departments: [{ id: ENG, name: "Engineering" }, { id: OPS, name: "Operations" }] };

describe("insights helpers", () => {
  it("offers the last 12 months, this year and last year", () => {
    const choices = periodChoices(new Date("2026-12-21T10:00:00Z"));
    expect(choices.map((c) => c.name)).toEqual(["Last 12 months", "2026", "2025"]);
    expect(choices[0]).not.toHaveProperty("from");
    expect(choices[1]).toMatchObject({ from: "2026-01-01", to: "2026-12-21" });
    expect(choices[2]).toMatchObject({ from: "2025-01-01", to: "2025-12-31" });
  });

  it("works out gaps, priorities and labels", () => {
    expect(belowRequired({ atOrAboveRequired: 62 })).toBe(38);
    expect(belowRequired({ atOrAboveRequired: null })).toBeNull();
    expect(gapPriority({ averageGap: 2 })).toBe("critical");
    expect(gapPriority({ averageGap: 1.9 })).toBe("moderate");
    expect(metPct({ assessed: 5, belowRequired: 3 })).toBe(40);
    expect(metPct({ assessed: 0, belowRequired: 0 })).toBe(0);
    expect(periodLabel(PERIOD)).toBe("22 Dec 2025 – 21 Dec 2026");
  });

  it("turns BCMS learning figures into the report", () => {
    const report = learningReport(learning());
    expect(report.kpis[0]).toEqual(["Training Completion", "75%", "9 of 12 assigned"]);
    expect(report.bars).toEqual([
      ["Completion", 75, "bg-navy"],
      ["Verification", 88, "bg-green-lime"],
    ]);
    expect(report.table.rows).toEqual([["Cloud Security Fundamentals", "5"]]);
  });
});

describe("LiveExecutiveInsights", () => {
  it("shows the organisation's figures from BCMS", async () => {
    fakeBcms({ "GET /org/departments": DEPARTMENTS, "GET /insights/overview": overview(), "GET /insights/gaps": gaps() });
    render(<LiveExecutiveInsights />);

    expect(await screen.findByText("74%")).toBeTruthy();
    expect(screen.getByText("9 people in scope")).toBeTruthy();
    expect(screen.getByText("30 of 40 skills verified")).toBeTruthy();
    expect(screen.getByText("80%")).toBeTruthy();
    expect(screen.getByText("38%")).toBeTruthy();
    const table = screen.getByRole("table");
    expect(within(table).getByText("Cloud Security")).toBeTruthy();
    expect(within(table).getByText("-2.2 Levels")).toBeTruthy();
    expect(within(table).getByText("3 Individuals")).toBeTruthy();
    expect(screen.getByLabelText("Proficiency distribution").textContent).toContain("3 · Apply75%");
  });

  it("filters by department and period", async () => {
    const bcms = fakeBcms({ "GET /org/departments": DEPARTMENTS, "GET /insights/overview": overview(), "GET /insights/gaps": gaps() });
    render(<LiveExecutiveInsights />);
    await screen.findByText("74%");
    expect(bcms.sent("GET", "/insights/gaps")[0]!.path).toBe("/insights/gaps?limit=10");

    await screen.findByRole("option", { name: "Operations" });
    await userEvent.selectOptions(screen.getByLabelText("Department"), OPS);
    await waitFor(() => expect(bcms.sent("GET", "/insights/overview").some((c) => c.path === `/insights/overview?departmentId=${OPS}`)).toBe(true));

    await userEvent.selectOptions(screen.getByLabelText("Period"), "2025");
    await waitFor(() =>
      expect(bcms.sent("GET", "/insights/overview").some((c) => c.path === `/insights/overview?departmentId=${OPS}&from=2025-01-01&to=2025-12-31`)).toBe(true),
    );
  });

  it("explains when nobody has verified results", async () => {
    fakeBcms({ "GET /org/departments": DEPARTMENTS, "GET /insights/overview": overview({ people: 0 }), "GET /insights/gaps": gaps() });
    render(<LiveExecutiveInsights />);
    expect(await screen.findByText(/No verified results yet/)).toBeTruthy();
  });

  it("shows BCMS's refusal", async () => {
    fakeBcms({
      "GET /org/departments": DEPARTMENTS,
      "GET /insights/overview": refuse(403, "FEATURE_DISABLED", "Reports are not included in your plan."),
      "GET /insights/gaps": gaps(),
    });
    render(<LiveExecutiveInsights />);
    expect(await screen.findByText(/Reports are not included in your plan/)).toBeTruthy();
  });
});

describe("LiveGapAnalysis", () => {
  it("shows the gaps for everyone, then for one department", async () => {
    const bcms = fakeBcms({ "GET /insights/overview": overview(), "GET /insights/gaps": gaps() });
    render(<LiveGapAnalysis />);

    expect(await screen.findByText("74%")).toBeTruthy();
    expect(screen.getByText(/Based on 9 people/)).toBeTruthy();
    expect(screen.getByText("Behavioural")).toBeTruthy();
    expect(screen.getAllByText("Cloud Security").length).toBeGreaterThan(1);
    expect(screen.getByText("Critical")).toBeTruthy();
    expect(screen.getByText("Moderate")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Legal" })).toBeNull();
    expect(bcms.sent("GET", "/insights/gaps")[0]!.path).toBe("/insights/gaps?limit=50");

    await userEvent.click(screen.getByRole("button", { name: "Operations" }));
    expect(await screen.findByText("55%")).toBeTruthy();
    expect(screen.getByText(/Based on 5 people/)).toBeTruthy();
    expect(bcms.sent("GET", "/insights/gaps").some((c) => c.path === `/insights/gaps?departmentId=${OPS}&limit=50`)).toBe(true);
  });

  const teamOverview = (teamSize = 4, withResults = 3) => ({
    team: { managerName: "Samuel Ojo", name: "Finance", department: { id: "d-fin", name: "Finance" } },
    cards: {
      teamSize,
      averageCapabilityScore: { percent: withResults ? 72 : null, employeesWithResults: withResults },
      pendingVerification: 0,
      skillsImproved: { value: null, available: false },
    },
    skillGaps: {
      total: 2,
      items: withResults
        ? [
            { skillKey: "cloud", name: "Cloud Security", category: "technical", averageGap: 2.5, employeesAffected: 2, employeesAssessed: 3, priority: "critical" },
            { skillKey: "comms", name: "Communication", category: "behavioural", averageGap: 1, employeesAffected: 1, employeesAssessed: 3, priority: "minor" },
          ]
        : [],
    },
    pendingVerification: { count: 0, employees: [] },
  });

  it("shows line managers their own team from the Manager Hub, not the organisation", async () => {
    useSessionStore.setState((s) => ({ user: { ...s.user, portal: "line_manager" } }));
    const bcms = fakeBcms({ "GET /manager/team/overview": teamOverview() });
    render(<LiveGapAnalysis />);
    expect(await screen.findByText("Team Developmental Actions")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Close the Cloud Security gap/ }).getAttribute("href")).toBe("/ai/plans");
    expect(screen.getByText("72%")).toBeTruthy();
    expect(screen.getByText(/Based on 3 people/)).toBeTruthy();
    expect(screen.getByText("Average gap 2.5 levels, 2 of 3 below the required level")).toBeTruthy();
    expect(screen.getAllByText("Minor").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "All departments" })).toBeNull();
    expect(bcms.sent("GET", "/manager/team/overview")[0]!.path).toBe("/manager/team/overview?gapLimit=all");
    expect(bcms.sent("GET", "/insights/overview")).toEqual([]);
    expect(bcms.sent("GET", "/insights/gaps")).toEqual([]);
  });

  it("tells a manager with no direct reports what to do", async () => {
    useSessionStore.setState((s) => ({ user: { ...s.user, portal: "line_manager" } }));
    fakeBcms({ "GET /manager/team/overview": teamOverview(0, 0) });
    render(<LiveGapAnalysis />);
    expect(await screen.findByText(/You have no direct reports in BCMS yet/)).toBeTruthy();
  });

  it("shows the team to anyone whose role cannot see organisation insights", async () => {
    useSessionStore.setState({ liveUser: { id: "u", permissions: ["employees.view"] } as never });
    const bcms = fakeBcms({ "GET /manager/team/overview": teamOverview() });
    render(<LiveGapAnalysis />);
    expect(await screen.findByText("Cloud Security", { selector: "td" })).toBeTruthy();
    expect(bcms.sent("GET", "/insights/overview")).toEqual([]);
    useSessionStore.setState({ liveUser: null });
  });
});

describe("LiveLearningReport", () => {
  it("shows training and its effect from BCMS", async () => {
    const bcms = fakeBcms({ "GET /org/departments": DEPARTMENTS, "GET /insights/learning": learning() });
    render(<LiveLearningReport />);

    expect(await screen.findByText("Training Completion")).toBeTruthy();
    expect(screen.getByText("9 of 12 assigned")).toBeTruthy();
    expect(screen.getByText("Cloud Security Fundamentals")).toBeTruthy();

    await userEvent.selectOptions(screen.getByLabelText("Period"), "2026");
    await waitFor(() => expect(bcms.sent("GET", "/insights/learning").some((c) => c.path.includes("from=2026-01-01"))).toBe(true));
  });

  it("says when no library resource was completed", async () => {
    fakeBcms({ "GET /org/departments": DEPARTMENTS, "GET /insights/learning": learning({ topResources: [] }) });
    render(<LiveLearningReport />);
    expect(await screen.findByText("No library resources completed in this period.")).toBeTruthy();
  });
});
