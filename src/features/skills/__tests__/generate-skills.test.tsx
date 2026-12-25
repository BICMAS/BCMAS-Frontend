import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LiveSkillsLibrary } from "@/features/skills/components/live-skills";
import { suggestionRequest } from "@/features/skills/services/library-ai";
import { fakeBcms, refuse, type Call } from "@/lib/bcms-client/__tests__/fake-bcms";
import { useSessionStore } from "@/stores/session-store";

vi.mock("next/navigation", () => ({ usePathname: () => "/skills", useRouter: () => ({ push: vi.fn() }) }));
afterEach(() => {
  vi.unstubAllGlobals();
  useSessionStore.setState({ liveUser: null });
});

const FINANCE = { id: "d-fin", name: "Finance" };
const LIBRARY = { skills: [{ id: "s1", name: "Data literacy", category: "knowledge", description: "", isActive: true }] };
const ROLES = {
  jobRoles: [
    { id: "r1", title: "Finance Analyst", status: "published", isActive: true, department: FINANCE },
    { id: "r2", title: "Old Role", status: "published", isActive: false, department: FINANCE },
  ],
};
const SUGGESTIONS = {
  skills: [
    { name: "Financial modelling", category: "technical", description: "Builds models.", reason: "Finance Analyst needs it." },
    { name: "Stakeholder management", category: "behavioural", description: "Works with others.", reason: "Finance needs it." },
  ],
  warnings: [],
};

const NEW_ID = "5a4ada50-1111-4222-8333-444455556666";
const created = (call: Call) => {
  const body = call.body as { name: string; category: string; description: string };
  return { skill: { id: NEW_ID, ...body, isActive: true } };
};

/** BCMS through fakeBcms; the AI service's route answered here. */
function backends(answers: Record<string, unknown>, ai: (body: unknown) => Response) {
  const bcms = fakeBcms(answers);
  const bcmsFetch = globalThis.fetch;
  const aiCalls: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (!url.startsWith("/api/ai/")) return bcmsFetch(url, init);
      expect(url).toBe("/api/ai/v1/skill-library/suggestions");
      const body = JSON.parse(String(init?.body));
      aiCalls.push(body);
      return ai(body);
    }),
  );
  return { bcms, aiCalls };
}

describe("Generate with AI in the Skills Library", () => {
  it("suggests skills from the job roles and adds the ticked ones as drafts", async () => {
    const user = userEvent.setup();
    const { bcms, aiCalls } = backends(
      {
        "GET /skills": LIBRARY,
        "GET /job-roles": ROLES,
        "POST /skills": created,
        [`PATCH /skills/${NEW_ID}`]: (call: Call) => ({ skill: { ...created({ ...call, body: SUGGESTIONS.skills[0] }).skill, isActive: false } }),
      },
      () => Response.json(SUGGESTIONS),
    );
    render(<LiveSkillsLibrary />);
    await user.click(await screen.findByRole("button", { name: "Generate with AI" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/your 1 job role and leave out the 1 skill/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText("Focus (optional)"), "finance team");
    await user.click(within(dialog).getByRole("button", { name: "Generate" }));

    expect(await within(dialog).findByText("Financial modelling")).toBeTruthy();
    expect(aiCalls[0]).toEqual({
      focus: "finance team",
      categories: ["technical", "behavioural", "knowledge"],
      count: 10,
      existing_skills: ["Data literacy"],
      roles: [{ title: "Finance Analyst", department: "Finance" }],
      departments: ["Finance"],
    });

    await user.click(within(dialog).getByText("Stakeholder management"));
    await user.click(within(dialog).getByRole("button", { name: "Add 1 as draft" }));

    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(bcms.sent("POST", "/skills").map((c) => c.body)).toEqual([
      { name: "Financial modelling", category: "technical", description: "Builds models." },
    ]);
    expect(bcms.sent("PATCH", `/skills/${NEW_ID}`)[0]?.body).toEqual({ isActive: false });
    // The library is read again from BCMS afterwards.
    expect(bcms.sent("GET", "/skills").length).toBeGreaterThan(1);
  });

  it("shows the AI service's message when it refuses", async () => {
    const user = userEvent.setup();
    backends({ "GET /skills": LIBRARY, "GET /job-roles": ROLES }, () =>
      Response.json(
        { error: { code: "forbidden", message: "You do not have access to this.", request_id: "r", retryable: false } },
        { status: 403 },
      ),
    );
    render(<LiveSkillsLibrary />);
    await user.click(await screen.findByRole("button", { name: "Generate with AI" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Generate" }));
    expect((await screen.findByRole("alert")).textContent).toContain("You do not have access to this.");
  });

  it("skips a name BCMS already has and keeps a failed one to try again", async () => {
    const user = userEvent.setup();
    const { bcms } = backends(
      {
        "GET /skills": LIBRARY,
        "GET /job-roles": ROLES,
        "POST /skills": (call: Call) =>
          (call.body as { name: string }).name === "Financial modelling"
            ? refuse(409, "SKILL_EXISTS", "The library already has a skill called \"Financial modelling\"")
            : refuse(500, "INTERNAL_SERVER_ERROR", "Something went wrong"),
      },
      () => Response.json(SUGGESTIONS),
    );
    render(<LiveSkillsLibrary />);
    await user.click(await screen.findByRole("button", { name: "Generate with AI" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Generate" }));
    await user.click(await within(dialog).findByRole("button", { name: "Add 2 as drafts" }));

    expect((await within(dialog).findByRole("alert")).textContent).toContain("Stakeholder management");
    expect(within(dialog).queryByText("Financial modelling")).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Add 1 as draft" })).toBeTruthy();
    expect(bcms.sent("PATCH", `/skills/${NEW_ID}`)).toEqual([]);
  });

  it("is not offered to people who cannot change skills", async () => {
    useSessionStore.setState({ liveUser: { id: "u", permissions: ["structure.view"] } as never });
    const { bcms } = backends({ "GET /skills": LIBRARY }, () => Response.json(SUGGESTIONS));
    render(<LiveSkillsLibrary />);
    expect(await screen.findByText("Data literacy")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Generate with AI" })).toBeNull();
    expect(bcms.sent("GET", "/job-roles")).toEqual([]);
  });
});

describe("The suggestion request", () => {
  it("lists each department once, sorted, and trims the focus", () => {
    const request = suggestionRequest(
      { focus: "  sales  ", categories: ["technical"], count: 5 },
      [],
      [
        { title: "B", department: "Sales" },
        { title: "A", department: "Finance" },
        { title: "C", department: "Sales" },
        { title: "D", department: null },
      ],
    );
    expect(request.focus).toBe("sales");
    expect(request.departments).toEqual(["Finance", "Sales"]);
  });
});
