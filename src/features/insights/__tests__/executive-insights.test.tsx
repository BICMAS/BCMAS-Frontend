import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMockUser } from "@/config/mock-users";
import { executiveSummary, reportFor } from "@/features/capability/services/analytics";
import {
  addCapabilityEvidence,
  assessmentsInCycle,
  decide,
  getAssessment,
  myAssessment,
  recordCalibration,
  releaseResults,
  resetCapability,
  sampleWorkforceSize,
  saveSelfRating,
  submitSelfAssessment,
} from "@/features/capability/services/capability";
import { hasRecentWorkEvidence } from "@/features/capability/services/scoring";
import { readyForVerification } from "@/features/capability/__tests__/ai-helpers";
import { ExecutiveInsightsView } from "@/features/insights";
import type { MockUser } from "@/types/user";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/insights" }));
let current: MockUser | null = null;
vi.mock("@/features/talent/use-hydrated-user", () => ({ useHydratedUser: () => current }));

const SARAH = getMockUser("user-sarah");
const JAMES = getMockUser("user-james");
const MICHAEL = getMockUser("user-michael");
const JAMES_ID = "cycle-h2-emp-8721";
const ELENA_ID = "cycle-h2-emp-7710";
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** Releases the current cycle: James submits, both are decided (James's first skill one level below). */
function releaseCurrentCycle() {
  for (const i of myAssessment(JAMES)!.items) {
    saveSelfRating(JAMES, JAMES_ID, i.skillId, 4);
    addCapabilityEvidence(JAMES, JAMES_ID, i.skillId, { title: "Project", fileNames: ["a.pdf"], notes: "", workDate: day(-30) });
  }
  submitSelfAssessment(JAMES, JAMES_ID);
  for (const id of [JAMES_ID, ELENA_ID]) readyForVerification(id);
  for (const id of [JAMES_ID, ELENA_ID]) {
    getAssessment(MICHAEL, id)!.items.forEach((i, n) => {
      // Skills without recent work evidence cannot be verified, so they are recorded one level below.
      const below = n === 0 || !hasRecentWorkEvidence(i);
      decide(MICHAEL, id, i.skillId, below
          ? { decision: "not_verified", level: i.required - 1, feedback: "Close.", adjustmentReason: "Calibrated with the team.", nextAction: "Coaching" }
          : { decision: "verified", feedback: "Good.", adjustmentReason: "Calibrated with the team." });
    });
  }
  recordCalibration(SARAH, "cycle-h2", "Compared decisions.");
  releaseResults(SARAH, "cycle-h2");
}

beforeEach(() => {
  resetCapability();
  current = SARAH;
});

describe("executive summary figures", () => {
  it("uses the latest cycle with released results only", () => {
    const s = executiveSummary(SARAH);
    const released = assessmentsInCycle(SARAH, "cycle-h1").filter((a) => a.releasedAt);
    const before = assessmentsInCycle(SARAH, "cycle-py-h2").filter((a) => a.releasedAt);
    const skillResults = released.reduce((n, a) => n + a.items.length, 0);
    expect(s.periods.map((p) => p.id)).toEqual(["cycle-h1", "cycle-py-h2", "cycle-py-h1"]);
    expect(s.people).toBe(released.length);
    expect(s.people).toBeGreaterThan(10);
    expect(s.workforce).toBe(sampleWorkforceSize("org-gec"));
    expect(s.averageMatch).toBe(reportFor(released).averageMatch);
    expect(s.change).toBe(reportFor(released).averageMatch! - reportFor(before).averageMatch!);
    expect(s.completion).toEqual({ submitted: released.length, total: released.length, percent: 100 });
    expect(s.departments.map((d) => d.department)).toEqual(["Commercial", "Finance & Accounting", "IT Infrastructure", "Modern Trade"]);
    expect(s.proficiency.reduce((sum, p) => sum + p.count, 0)).toBe(skillResults);
    expect(s.critical.of).toBe(skillResults);
    expect(s.gaps.length).toBeGreaterThan(0);
    expect(s.gaps.every((g) => g.averageGap > 0 && g.affected.length > 0)).toBe(true);
  });

  it("shows capability improving over the demo cycles", () => {
    const trend = executiveSummary(SARAH).trend;
    expect(trend).toHaveLength(3);
    expect(trend[2]!.match!).toBeGreaterThan(trend[0]!.match!);
  });

  it("compares with the previous released cycle and can show an earlier period", () => {
    releaseCurrentCycle();
    const latest = executiveSummary(SARAH);
    const h1 = executiveSummary(SARAH, "cycle-h1");
    expect(latest.periods.map((p) => p.id)).toEqual(["cycle-h2", "cycle-h1", "cycle-py-h2", "cycle-py-h1"]);
    expect(latest.people).toBe(2);
    expect(latest.change).toBe(latest.averageMatch! - h1.averageMatch!);
    expect(latest.trend.map((t) => t.cycle).slice(-2)).toEqual([h1.period!.name, latest.period!.name]);
    expect(executiveSummary(SARAH, "cycle-py-h1").change).toBeNull();
  });

  it("shows nothing to people outside the organisation", () => {
    const s = executiveSummary({ ...SARAH, organisationId: "org-other" });
    expect(s.period).toBeNull();
    expect(s.workforce).toBe(0);
  });
});

describe("Executive Insights page", () => {
  it("shows the KPIs, gaps and a period choice from released results", async () => {
    releaseCurrentCycle();
    render(<ExecutiveInsightsView />);
    expect(screen.getByRole("heading", { name: "Organisational Capability Insights" })).toBeTruthy();
    const latest = executiveSummary(SARAH);
    expect(screen.getByText(`${latest.averageMatch}%`)).toBeTruthy();
    expect(screen.getByText(`Of ${sampleWorkforceSize("org-gec")} employees`)).toBeTruthy();
    const gaps = screen.getByRole("table");
    expect(within(gaps).getAllByRole("link", { name: /Drill down into/ }).length).toBe(Math.min(5, latest.gaps.length));
    await userEvent.selectOptions(screen.getByLabelText("Period"), "cycle-py-h1");
    expect(screen.getByText("First released cycle")).toBeTruthy();
  });

  it("explains when no results have been released", () => {
    current = { ...SARAH, organisationId: "org-other" };
    render(<ExecutiveInsightsView />);
    expect(screen.getByText(/No released results yet/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /Export Executive Summary/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
