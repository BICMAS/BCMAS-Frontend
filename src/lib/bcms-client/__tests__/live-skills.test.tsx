import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LiveFrameworkSettings, LiveSkillDetail, LiveSkillsLibrary } from "@/features/skills/components/live-skills";
import { DEFAULT_FRAMEWORK, type BcmsSkill } from "@/features/skills/services/live-skills";
import { useSessionStore } from "@/stores/session-store";

import { fakeBcms, refuse, type Call } from "./fake-bcms";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ usePathname: () => "/skills", useRouter: () => ({ push, refresh }) }));
afterEach(() => {
  vi.unstubAllGlobals();
  useSessionStore.setState({ liveUser: null });
});

const ID = "5a0e1b2c-3d4e-4f50-8a6b-7c8d9e0f1a2b";
const COPY_ID = "6b1f2c3d-4e5f-4a61-8b7c-8d9e0f1a2b3c";
const skill = (o: Partial<BcmsSkill> = {}): BcmsSkill => ({
  id: ID,
  name: "Cloud Architecture",
  category: "technical",
  description: "Designs secure, scalable cloud systems.",
  ref: null,
  isActive: true,
  jobRoleCount: 3,
  ...o,
});
const RETIRED_ID = "7c2a3d4e-5f60-4b72-8c8d-9e0f1a2b3c4d";
const LIBRARY = {
  skills: [
    skill({ status: "published", employeeCount: 12, requiredLevels: { min: 3, max: 5 } }),
    skill({ id: COPY_ID, name: "Negotiation", category: "behavioural", isActive: false, status: "draft", jobRoleCount: 0 }),
    skill({ id: RETIRED_ID, name: "Mainframe Operations", isActive: false, status: "retired", jobRoleCount: 0 }),
  ],
  categories: [],
};
const FRAMEWORK = { levels: DEFAULT_FRAMEWORK.map((l) => ({ ...l, isDefault: true })) };
const canManage = (yes: boolean) =>
  useSessionStore.setState({ liveUser: { permissions: yes ? ["structure.manage"] : [] } as never });

describe("Skills Library from BCMS", () => {
  it("lists drafts and published skills with their role and employee counts, leaving out retired ones", async () => {
    const bcms = fakeBcms({ "GET /skills": LIBRARY, "GET /skills/duplicates": { pairs: [] } });
    render(<LiveSkillsLibrary />);
    const row = (await screen.findByRole("link", { name: "Cloud Architecture" })).closest("tr")!;
    expect(row.textContent).toContain("3 Roles");
    expect(row.textContent).toContain("12");
    expect(row.textContent).toContain("published");
    expect(within(screen.getByRole("link", { name: "Negotiation" }).closest("tr")!).getByText("draft")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Mainframe Operations" })).toBeNull();
    expect(bcms.sent("GET", "/skills")[0]!.path).toBe("/skills?includeInactive=true");
    // No likely duplicates, so no banner.
    expect(screen.queryByText("Potential Duplicates Detected")).toBeNull();
  });

  it("shows BCMS's likely duplicates, and Review Now lists only them until pressed again", async () => {
    fakeBcms({
      "GET /skills": LIBRARY,
      "GET /skills/duplicates": {
        pairs: [{ skills: [{ id: ID, name: "Cloud Architecture" }, { id: COPY_ID, name: "Negotiation" }], reason: "similar_spelling", score: 0.8 }],
      },
    });
    render(<LiveSkillsLibrary />);
    expect((await screen.findByText(/BCMS has identified 2 skills/)).textContent).toContain("may overlap");
    await userEvent.click(screen.getByRole("button", { name: "Review Now" }));
    expect(screen.getByRole("link", { name: "Negotiation" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Show All Skills" }));
    expect(screen.getByRole("button", { name: "Review Now" })).toBeTruthy();
  });

  it("duplicates a skill in BCMS as a draft copy with its levels, renaming it when the name is taken", async () => {
    const LEVELS = [{ level: 3, label: "Apply", description: "Designs one service end to end", indicators: ["Picks the right region"] }];
    const bcms = fakeBcms({
      "GET /skills": { skills: [skill({ status: "published", levels: LEVELS })] },
      "POST /skills": (call: Call) =>
        (call.body as { name: string }).name === "Cloud Architecture (Copy)"
          ? refuse(409, "SKILL_EXISTS", "The library already has that skill")
          : { skill: skill({ id: COPY_ID, name: (call.body as { name: string }).name, status: "draft", isActive: false }) },
    });
    render(<LiveSkillsLibrary />);
    await userEvent.click(await screen.findByRole("button", { name: "Duplicate Cloud Architecture" }));
    const copy = await screen.findByRole("link", { name: "Cloud Architecture (Copy 2)" });
    expect(copy.getAttribute("href")).toBe(`/skills/${COPY_ID}`);
    const copyOf = (name: string) => ({
      name,
      category: "technical",
      description: "Designs secure, scalable cloud systems.",
      status: "draft",
      levels: LEVELS,
    });
    expect(bcms.sent("POST", "/skills").map((c) => c.body)).toEqual([
      copyOf("Cloud Architecture (Copy)"),
      copyOf("Cloud Architecture (Copy 2)"),
    ]);
    expect(bcms.sent("PATCH", `/skills/${COPY_ID}`)).toHaveLength(0);
  });

  it("hides Duplicate from someone without structure.manage", async () => {
    canManage(false);
    fakeBcms({ "GET /skills": LIBRARY });
    render(<LiveSkillsLibrary />);
    await screen.findByRole("link", { name: "Cloud Architecture" });
    expect(screen.queryByRole("button", { name: /^Duplicate/ })).toBeNull();
  });

  it("says why when BCMS cannot list the skills", async () => {
    fakeBcms({ "GET /skills": refuse(500, "ERROR", "BCMS is having trouble") });
    render(<LiveSkillsLibrary />);
    expect((await screen.findByRole("alert")).textContent).toContain("BCMS is having trouble");
    expect(screen.getByRole("heading", { name: "Skills Library" })).toBeTruthy();
  });
});

describe("Skill detail from BCMS", () => {
  it("shows the skill's own levels, the framework's where it has none, and how many roles use it", async () => {
    fakeBcms({
      [`GET /skills/${ID}`]: { skill: skill({ levels: [{ level: 1, label: "Starter", description: "Follows a runbook to deploy", indicators: [] }] }) },
      "GET /skills/framework": FRAMEWORK,
    });
    render(<LiveSkillDetail skillId={ID} />);
    expect(await screen.findByRole("heading", { name: "Cloud Architecture" })).toBeTruthy();
    expect(screen.getByText("Used by 3 roles.")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "L7" })).toBeTruthy();
    const label = screen.getByLabelText("Level label") as HTMLInputElement;
    expect([label.value, label.readOnly]).toEqual(["Starter", false]);
    await userEvent.click(screen.getByRole("tab", { name: "L2" }));
    expect((screen.getByLabelText("Level label") as HTMLInputElement).value).toBe("Assist");
  });

  it("publishes and saves drafts by status, sending only the levels that are the skill's own", async () => {
    const bcms = fakeBcms({
      [`GET /skills/${ID}`]: { skill: skill({ isActive: false, status: "draft" }) },
      "GET /skills/framework": FRAMEWORK,
      [`PATCH /skills/${ID}`]: (call: Call) => ({ skill: skill({ ...(call.body as object) }) }),
    });
    render(<LiveSkillDetail skillId={ID} />);
    const name = await screen.findByLabelText("Skill Name");
    await userEvent.clear(name);
    await userEvent.type(name, "Cloud Platform Design");
    await userEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(await screen.findByRole("heading", { name: "Cloud Platform Design" })).toBeTruthy();
    const level = screen.getByLabelText("Level label");
    await userEvent.clear(level);
    await userEvent.type(level, "Starter");
    await userEvent.click(screen.getByRole("button", { name: "Save draft" }));
    const details = { name: "Cloud Platform Design", description: "Designs secure, scalable cloud systems." };
    expect(bcms.sent("PATCH", `/skills/${ID}`).map((c) => c.body)).toEqual([
      { ...details, status: "published", levels: [] },
      {
        ...details,
        status: "draft",
        levels: [{ level: 1, label: "Starter", description: "Works under close direction on routine tasks", indicators: [] }],
      },
    ]);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("says when BCMS has no such skill, instead of a blank 404", async () => {
    fakeBcms({ [`GET /skills/${ID}`]: refuse(404, "NOT_FOUND", "Skill not found"), "GET /skills/framework": FRAMEWORK });
    render(<LiveSkillDetail skillId={ID} />);
    expect((await screen.findByRole("alert")).textContent).toContain("Skill not found");
  });

  it("cannot be saved by someone without structure.manage", async () => {
    canManage(false);
    fakeBcms({ [`GET /skills/${ID}`]: { skill: skill() }, "GET /skills/framework": FRAMEWORK });
    render(<LiveSkillDetail skillId={ID} />);
    expect((await screen.findByRole("button", { name: "Publish" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("Framework settings from BCMS", () => {
  it("edits the names and descriptions of the seven levels, with nothing BCMS cannot keep", async () => {
    const bcms = fakeBcms({
      "GET /skills/framework": FRAMEWORK,
      "PUT /skills/framework": (call: Call) => ({ levels: (call.body as { levels: unknown[] }).levels }),
    });
    render(<LiveFrameworkSettings />);
    const first = (await screen.findAllByLabelText("Label"))[0]!;
    expect(screen.getAllByLabelText("Label")).toHaveLength(7);
    expect(screen.queryByLabelText("Summary")).toBeNull();
    expect(screen.queryByLabelText("Tag")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add level" })).toBeNull();
    await userEvent.clear(first);
    await userEvent.type(first, "Learner");
    await userEvent.click(screen.getByRole("button", { name: "Save framework" }));
    await waitFor(() => expect(bcms.sent("PUT", "/skills/framework")).toHaveLength(1));
    const sent = bcms.sent("PUT", "/skills/framework")[0]!.body as { levels: { level: number; label: string; description: string }[] };
    expect(sent.levels).toHaveLength(7);
    expect(sent.levels[0]).toEqual({ level: 1, label: "Learner", description: "Works under close direction on routine tasks" });
  });

  it("resets to BCMS's defaults", async () => {
    const bcms = fakeBcms({
      "GET /skills/framework": { levels: FRAMEWORK.levels.map((l) => (l.level === 1 ? { ...l, label: "Learner", isDefault: false } : l)) },
      "PUT /skills/framework": (call: Call) => ({ levels: (call.body as { levels: unknown[] }).levels }),
    });
    render(<LiveFrameworkSettings />);
    await userEvent.click(await screen.findByRole("button", { name: "Reset defaults" }));
    await userEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(bcms.sent("PUT", "/skills/framework")[0]!.body).toEqual({ levels: DEFAULT_FRAMEWORK });
    expect(((await screen.findAllByLabelText("Label"))[0] as HTMLInputElement).value).toBe("Follow");
  });
});
