import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LiveSkillsLibrary } from "@/features/skills/components/live-skills";
import { fakeBcms, refuse, type Call } from "@/lib/bcms-client/__tests__/fake-bcms";
import { useSessionStore } from "@/stores/session-store";

vi.mock("next/navigation", () => ({ usePathname: () => "/skills", useRouter: () => ({ push: vi.fn() }) }));
afterEach(() => {
  vi.unstubAllGlobals();
  useSessionStore.setState({ liveUser: null });
});

const ID = "5a4ada50-1111-4222-8333-444455556666";
const LIBRARY = { skills: [{ id: "s1", name: "Data literacy", category: "knowledge", description: "", isActive: true }] };
const created = (call: Call) => ({ skill: { id: ID, ...(call.body as object), isActive: true } });

async function fillIn(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "New Skill" }));
  const dialog = await screen.findByRole("dialog");
  await user.type(within(dialog).getByLabelText("Name"), "  Negotiation ");
  await user.selectOptions(within(dialog).getByLabelText("Category"), "behavioural");
  await user.type(within(dialog).getByLabelText("Description (optional)"), "Reaches agreements.");
  return dialog;
}

describe("New Skill in the live Skills Library", () => {
  it("publishes a new skill and reads the library again", async () => {
    const user = userEvent.setup();
    const bcms = fakeBcms({ "GET /skills": LIBRARY, "GET /job-roles": { jobRoles: [] }, "POST /skills": created });
    render(<LiveSkillsLibrary />);
    const dialog = await fillIn(user);
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));

    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(bcms.sent("POST", "/skills")[0]?.body).toEqual({ name: "Negotiation", category: "behavioural", description: "Reaches agreements." });
    expect(bcms.sent("PATCH", `/skills/${ID}`)).toEqual([]);
    expect(bcms.sent("GET", "/skills").length).toBeGreaterThan(1);
  });

  it("saves a draft by making the new skill inactive", async () => {
    const user = userEvent.setup();
    const bcms = fakeBcms({
      "GET /skills": LIBRARY,
      "GET /job-roles": { jobRoles: [] },
      "POST /skills": created,
      [`PATCH /skills/${ID}`]: (call: Call) => ({ skill: { ...created({ ...call, body: { name: "Negotiation" } }).skill, isActive: false } }),
    });
    render(<LiveSkillsLibrary />);
    const dialog = await fillIn(user);
    await user.click(within(dialog).getByRole("button", { name: "Save as draft" }));

    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(bcms.sent("PATCH", `/skills/${ID}`)[0]?.body).toEqual({ isActive: false });
  });

  it("keeps the form open with BCMS's message when the name is taken", async () => {
    const user = userEvent.setup();
    fakeBcms({
      "GET /skills": LIBRARY,
      "GET /job-roles": { jobRoles: [] },
      "POST /skills": refuse(409, "SKILL_EXISTS", 'The library already has a skill called "Negotiation"'),
    });
    render(<LiveSkillsLibrary />);
    const dialog = await fillIn(user);
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));

    expect((await within(dialog).findByRole("alert")).textContent).toContain("already has a skill called");
    expect((within(dialog).getByLabelText("Name") as HTMLInputElement).value).toBe("  Negotiation ");
  });

  it("needs a name of at least 2 characters", async () => {
    const user = userEvent.setup();
    fakeBcms({ "GET /skills": LIBRARY, "GET /job-roles": { jobRoles: [] } });
    render(<LiveSkillsLibrary />);
    await user.click(await screen.findByRole("button", { name: "New Skill" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "A");
    expect((within(dialog).getByRole("button", { name: "Publish" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(dialog).getByRole("button", { name: "Save as draft" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("is not offered to people who cannot change skills", async () => {
    useSessionStore.setState({ liveUser: { id: "u", permissions: ["structure.view"] } as never });
    fakeBcms({ "GET /skills": LIBRARY });
    render(<LiveSkillsLibrary />);
    expect(await screen.findByText("Data literacy")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New Skill" })).toBeNull();
  });
});
