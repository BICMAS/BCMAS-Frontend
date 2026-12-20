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
const LIBRARY = { skills: [skill(), skill({ id: COPY_ID, name: "Negotiation", category: "behavioural", isActive: false, jobRoleCount: 0 })], categories: [] };
const FRAMEWORK = { levels: DEFAULT_FRAMEWORK.map((l) => ({ ...l, isDefault: true })) };
const canManage = (yes: boolean) =>
  useSessionStore.setState({ liveUser: { permissions: yes ? ["structure.manage"] : [] } as never });

describe("Skills Library from BCMS", () => {
  it("lists the organisation's skills, inactive ones as drafts, with their role counts", async () => {
    const bcms = fakeBcms({ "GET /skills": LIBRARY });
    render(<LiveSkillsLibrary />);
    const row = (await screen.findByRole("link", { name: "Cloud Architecture" })).closest("tr")!;
    expect(row.textContent).toContain("3 Roles");
    expect(row.textContent).toContain("published");
    expect(within(screen.getByRole("link", { name: "Negotiation" }).closest("tr")!).getByText("draft")).toBeTruthy();
    expect(bcms.calls[0]!.path).toBe("/skills?includeInactive=true");
    // BCMS has no duplicate suggestions, so the sample's banner is gone.
    expect(screen.queryByText("Potential Duplicates Detected")).toBeNull();
  });

  it("duplicates a skill in BCMS as an inactive copy, renaming it when the name is taken", async () => {
    const bcms = fakeBcms({
      "GET /skills": LIBRARY,
      "POST /skills": (call: Call) =>
        (call.body as { name: string }).name === "Cloud Architecture (Copy)"
          ? refuse(409, "SKILL_EXISTS", "The library already has that skill")
          : { skill: skill({ id: COPY_ID, name: (call.body as { name: string }).name }) },
      [`PATCH /skills/${COPY_ID}`]: { skill: skill({ id: COPY_ID, name: "Cloud Architecture (Copy 2)", isActive: false, jobRoleCount: 0 }) },
    });
    render(<LiveSkillsLibrary />);
    await userEvent.click(await screen.findByRole("button", { name: "Duplicate Cloud Architecture" }));
    const copy = await screen.findByRole("link", { name: "Cloud Architecture (Copy 2)" });
    expect(copy.getAttribute("href")).toBe(`/skills/${COPY_ID}`);
    expect(bcms.sent("POST", "/skills").map((c) => c.body)).toEqual([
      { name: "Cloud Architecture (Copy)", category: "technical", description: "Designs secure, scalable cloud systems." },
      { name: "Cloud Architecture (Copy 2)", category: "technical", description: "Designs secure, scalable cloud systems." },
    ]);
    expect(bcms.sent("PATCH", `/skills/${COPY_ID}`)[0]!.body).toEqual({ isActive: false });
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
  it("shows the skill with the organisation's levels, read-only, and how many roles use it", async () => {
    fakeBcms({ [`GET /skills/${ID}`]: { skill: skill() }, "GET /skills/framework": FRAMEWORK });
    render(<LiveSkillDetail skillId={ID} />);
    expect(await screen.findByRole("heading", { name: "Cloud Architecture" })).toBeTruthy();
    expect(screen.getByText("Used by 3 roles.")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "L7" })).toBeTruthy();
    const label = screen.getByLabelText("Level label") as HTMLInputElement;
    expect([label.value, label.readOnly]).toEqual(["Follow", true]);
  });

  it("publishes by saving the details and making the skill active; a draft makes it inactive", async () => {
    const bcms = fakeBcms({
      [`GET /skills/${ID}`]: { skill: skill({ isActive: false }) },
      "GET /skills/framework": FRAMEWORK,
      [`PATCH /skills/${ID}`]: (call: Call) => ({ skill: skill({ ...(call.body as object) }) }),
    });
    render(<LiveSkillDetail skillId={ID} />);
    const name = await screen.findByLabelText("Skill Name");
    await userEvent.clear(name);
    await userEvent.type(name, "Cloud Platform Design");
    await userEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(await screen.findByRole("heading", { name: "Cloud Platform Design" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(bcms.sent("PATCH", `/skills/${ID}`).map((c) => c.body)).toEqual([
      { name: "Cloud Platform Design", description: "Designs secure, scalable cloud systems.", isActive: true },
      { name: "Cloud Platform Design", description: "Designs secure, scalable cloud systems.", isActive: false },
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
