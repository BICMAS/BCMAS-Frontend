import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LiveTeamDashboard } from "@/features/manager/components/live-team";

import { fakeBcms } from "./fake-bcms";

vi.mock("next/navigation", () => ({ usePathname: () => "/manager", useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
afterEach(() => vi.unstubAllGlobals());

const MARCUS = "f0000000-0000-4000-8000-000000000002";

const action = (key: string, label: string, pending: number | null) => ({ key, label, pending, available: pending !== null });

const overview = (o: { improved?: number | null; actions?: ReturnType<typeof action>[] } = {}) => ({
  team: { managerName: "Dana Admin", name: "IT Infrastructure", department: { id: "d1", name: "IT Infrastructure" } },
  cards: {
    teamSize: 3,
    averageCapabilityScore: { percent: 89, employeesWithResults: 2 },
    pendingVerification: 1,
    skillsImproved: { value: o.improved === undefined ? 2 : o.improved, available: true, employeesCompared: o.improved === null ? 0 : 1 },
  },
  actions: o.actions ?? [
    action("complete_assessments", "Complete assessments", 2),
    action("verify_capabilities", "Verify capabilities", 1),
    { ...action("review_development_plans", "Review development plans", 1), employeeIds: [MARCUS] },
    { ...action("follow_up_learning", "Follow up on learning", 3), employeeIds: [MARCUS] },
  ],
  skillGaps: { total: 0, items: [] },
  pendingVerification: { count: 0, employees: [] },
});

describe("the live Manager Hub", () => {
  it("lists the Manager Action Centre, each action linking to where it is done", async () => {
    fakeBcms({ "GET /manager/team/overview": overview() });
    render(<LiveTeamDashboard />);

    const centre = await screen.findByRole("region", { name: "Manager Action Centre" });
    const rows = within(centre).getAllByRole("listitem");
    expect(rows.map((r) => [r.querySelector("p")!.textContent, within(r).getByRole("link", { name: "Open" }).getAttribute("href")])).toEqual([
      ["Complete assessments", "/manager/team"],
      ["Verify capabilities", "/verification/team"],
      ["Review development plans", "/ai/plans"],
      ["Follow up on learning", "/training-plan"],
    ]);
    expect(within(centre).getByText("1 plan needs attention")).toBeTruthy();
    expect(within(centre).getByText("3 learning activities are overdue")).toBeTruthy();
    expect(within(centre).getByText("2 people have skills not yet assessed")).toBeTruthy();
  });

  it("leaves out actions BCMS says are not available, such as without the L&D Library", async () => {
    fakeBcms({
      "GET /manager/team/overview": overview({
        actions: [
          action("complete_assessments", "Complete assessments", 0),
          action("verify_capabilities", "Verify capabilities", 1),
          action("review_development_plans", "Review development plans", null),
          action("follow_up_learning", "Follow up on learning", null),
        ],
      }),
    });
    render(<LiveTeamDashboard />);

    expect(await screen.findByText("Manager Action Centre")).toBeTruthy();
    expect(screen.queryByText("Review development plans")).toBeNull();
    expect(screen.queryByText("Follow up on learning")).toBeNull();
    expect(screen.getByText("Nothing pending")).toBeTruthy();
  });

  it('shows "—" for skills improved until someone can be compared', async () => {
    fakeBcms({ "GET /manager/team/overview": overview({ improved: null }) });
    render(<LiveTeamDashboard />);
    await screen.findByText("Skills improved");
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.queryByText("0")).toBeNull();
  });
});
