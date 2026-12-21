import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The session is kept in localStorage, which this test environment lacks.
vi.hoisted(() => {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k), clear: () => data.clear(), key: () => null, length: 0 },
  });
});

import { LiveSwitch } from "@/components/bcms/live-switch";
import { inviteLinkOnThisApp, LiveUsersView } from "@/features/accounts/components/live-users-view";
import { LiveTemplate } from "@/features/assessment-library/components/live-templates";
import { LiveRoleProfile } from "@/features/roles/components/live-role-profile";
import type { SessionUser } from "@/lib/bcms-api/session-user";
import type { AssessmentTemplate, BcmsUser, JobRoleDetail } from "@/lib/bcms-client/types";
import { useSessionStore } from "@/stores/session-store";

import { fakeBcms } from "./fake-bcms";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/" }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/features/accounts/components/access-roles-panel", () => ({ AccessRolesPanel: () => null }));

const ID = "11111111-2222-4333-8444-555555555555";
const OTHER = "22222222-2222-4333-8444-555555555555";
const PERSON: SessionUser = {
  id: `live-${ID}`, name: "Ada Obi", email: "ada@acme.example", roleLabel: "HR Admin", portal: "organisation_admin", jobTitle: "", avatarUrl: "", organisationId: "o", organisationName: "Acme", unreadNotifications: 0,
};
const signIn = (user: Partial<SessionUser> = {}) => useSessionStore.getState().setLiveUser({ ...PERSON, ...user });

beforeEach(() => signIn());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  useSessionStore.getState().clearLiveUser();
});

describe("Users from BCMS", () => {
  const role = { id: OTHER, name: "HR Manager", isSystem: false };
  const ada: BcmsUser = { id: ID, email: PERSON.email, firstName: "Ada", lastName: "Obi", isActive: true, lastLoginAt: null, status: "active", role };
  const sam: BcmsUser = { ...ada, id: OTHER, email: "sam@acme.example", firstName: "Sam", lastName: "Lee", status: "invited" };

  async function inviteSam() {
    render(<LiveUsersView />);
    await userEvent.click(await screen.findByRole("button", { name: /Invite user/ }));
    const dialog = within(await screen.findByRole("dialog"));
    await userEvent.type(dialog.getByLabelText("First name"), "Sam");
    await userEvent.type(dialog.getByLabelText("Last name"), "Lee");
    await userEvent.type(dialog.getByLabelText("Email"), "sam@acme.example");
    await userEvent.selectOptions(await dialog.findByLabelText("Access role"), OTHER);
    await userEvent.click(dialog.getByRole("button", { name: "Create invite link" }));
  }
  const bcmsLink = (token: string) => `http://localhost:3000/set-password?token=${token}`;
  const appLink = (token: string) => `${window.location.origin}/set-password?token=${token}`;

  it("invites someone and shows their set-password link, on this app, to copy", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const bcms = fakeBcms({
      "GET /users": { users: [ada] },
      "GET /roles": { roles: [role] },
      "POST /users": { user: sam, inviteSent: false, inviteUrl: bcmsLink("tok-1") },
    });
    await inviteSam();
    expect(bcms.sent("POST", "/users")[0]!.body).toEqual({ firstName: "Sam", lastName: "Lee", email: "sam@acme.example", roleId: OTHER });
    const dialog = within(await screen.findByRole("dialog", { name: "Invite link ready" }));
    expect((dialog.getByLabelText("Set-password link") as HTMLInputElement).value).toBe(appLink("tok-1"));
    await userEvent.click(dialog.getByRole("button", { name: "Copy invite link" }));
    expect(writeText).toHaveBeenCalledWith(appLink("tok-1"));
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("gives an invited person a new link from their row", async () => {
    const bcms = fakeBcms({ "GET /users": { users: [ada, sam] }, [`POST /users/${OTHER}/resend-invite`]: { inviteSent: false, inviteUrl: bcmsLink("tok-2") } });
    render(<LiveUsersView />);
    await userEvent.click(await screen.findByRole("button", { name: "Actions for Sam Lee" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Copy invite link" }));
    const dialog = within(await screen.findByRole("dialog", { name: "New invite link" }));
    expect((dialog.getByLabelText("Set-password link") as HTMLInputElement).value).toBe(appLink("tok-2"));
    expect(dialog.getByText(/Earlier links no longer work/)).toBeTruthy();
    expect(bcms.sent("POST", `/users/${OTHER}/resend-invite`)).toHaveLength(1);
  });

  it("still reports the email when BCMS sends invitations itself", async () => {
    fakeBcms({ "GET /users": { users: [ada] }, "GET /roles": { roles: [role] }, "POST /users": { user: sam, inviteSent: false } });
    await inviteSam();
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith("The invitation email could not be sent", expect.anything()));
    expect(screen.queryByRole("dialog", { name: /invite link/i })).toBeNull();
  });

  describe("offering to add the invited person to the employee directory", () => {
    const summary = { current: 0, aligned: 0, pending: 0, unmapped: 0, exception: 0 };
    const nobody = { employees: [], total: 0, page: 1, pageSize: 5, summary };

    it("asks once the invite link is dealt with, then adds them with their name and email filled in", async () => {
      const bcms = fakeBcms({
        "GET /users": { users: [ada] },
        "GET /roles": { roles: [role] },
        "POST /users": { user: sam, inviteSent: false, inviteUrl: bcmsLink("tok-3") },
        "GET /employees": nobody,
        "GET /org/departments": { departments: [] },
        "GET /job-roles": { jobRoles: [] },
        "POST /employees": { employee: {} },
      });
      await inviteSam();
      await userEvent.click(within(await screen.findByRole("dialog", { name: "Invite link ready" })).getByRole("button", { name: "Done" }));
      const prompt = within(await screen.findByRole("dialog", { name: "Add Sam Lee to the employee directory?" }));
      expect(bcms.sent("GET", "/employees")[0]!.path).toContain("search=sam%40acme.example");
      await userEvent.click(prompt.getByRole("button", { name: "Add to directory" }));
      const form = within(await screen.findByRole("dialog", { name: "Add employee" }));
      expect((form.getByLabelText("Full name") as HTMLInputElement).value).toBe("Sam Lee");
      expect((form.getByLabelText("Work email") as HTMLInputElement).value).toBe("sam@acme.example");
      await userEvent.type(form.getByLabelText("Employee ID"), "E-104");
      await userEvent.click(form.getByRole("button", { name: "Add employee" }));
      await waitFor(() => expect(bcms.sent("POST", "/employees")[0]?.body).toMatchObject({ employeeCode: "E-104", fullName: "Sam Lee", email: "sam@acme.example" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });

    it("can be put off", async () => {
      const bcms = fakeBcms({ "GET /users": { users: [ada] }, "GET /roles": { roles: [role] }, "POST /users": { user: sam, inviteSent: true }, "GET /employees": nobody });
      await inviteSam();
      await userEvent.click(within(await screen.findByRole("dialog", { name: /employee directory/ })).getByRole("button", { name: "Not now" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(bcms.sent("POST", "/employees")).toHaveLength(0);
    });

    it("says nothing when they are already in the directory", async () => {
      const listed = { ...nobody, employees: [{ id: OTHER, email: "sam@acme.example" }], total: 1 };
      const bcms = fakeBcms({ "GET /users": { users: [ada] }, "GET /roles": { roles: [role] }, "POST /users": { user: sam, inviteSent: true }, "GET /employees": listed });
      await inviteSam();
      await waitFor(() => expect(bcms.sent("GET", "/employees")).toHaveLength(1));
      await new Promise((r) => setTimeout(r, 50));
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("does not ask people who cannot add employees", async () => {
      signIn({ permissions: ["users.manage"] });
      const bcms = fakeBcms({ "GET /users": { users: [ada] }, "GET /roles": { roles: [role] }, "POST /users": { user: sam, inviteSent: true } });
      await inviteSam();
      await waitFor(() => expect(bcms.sent("POST", "/users")).toHaveLength(1));
      await new Promise((r) => setTimeout(r, 50));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(bcms.sent("GET", "/employees")).toHaveLength(0);
    });
  });

  it("only puts BCMS's token on this app's own set-password page", () => {
    expect(inviteLinkOnThisApp(bcmsLink("a b"), "https://bcmas.example")).toBe("https://bcmas.example/set-password?token=a+b");
    expect(inviteLinkOnThisApp("https://evil.example/x", "https://bcmas.example")).toBeNull();
    expect(inviteLinkOnThisApp("not a url", "https://bcmas.example")).toBeNull();
    expect(inviteLinkOnThisApp(null, "https://bcmas.example")).toBeNull();
  });

  it("does not offer to deactivate yourself, and hides changes from people who cannot make them", async () => {
    fakeBcms({ "GET /users": { users: [ada, sam] } });
    const { unmount } = render(<LiveUsersView />);
    await userEvent.click(await screen.findByRole("button", { name: "Actions for Ada Obi" }));
    expect(await screen.findByRole("menuitem", { name: "Edit" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Deactivate" })).toBeNull();
    unmount();
    signIn({ permissions: ["users.view"] });
    render(<LiveUsersView />);
    expect(await screen.findByText("Sam Lee")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Actions for|Invite user/ })).toBeNull();
  });
});

describe("Skills profiles from BCMS", () => {
  const role: JobRoleDetail = {
    id: ID, title: "Engineer", status: "draft", isActive: true, department: { id: OTHER, name: "IT" }, overview: "Builds things", jobDescription: "", useInternalFramework: true, useIndustryStandards: false,
    profileGeneratedAt: null, submittedAt: null, reviewedAt: null, reviewNote: null, employeeCount: 0,
    skills: [{ id: OTHER, name: "SQL", category: "technical", description: null, requiredLevel: 4, weight: 0.7, source: null, isApproved: false }],
  };

  it("accepts a skill, then submits the profile for review", async () => {
    const accepted = { ...role, skills: [{ ...role.skills[0]!, isApproved: true }] };
    const bcms = fakeBcms({
      [`GET /job-roles/${ID}`]: { jobRole: role },
      [`PUT /job-roles/${ID}/skills/approval`]: { jobRole: accepted },
      [`POST /job-roles/${ID}/profile/submit`]: { jobRole: { ...accepted, status: "awaiting_review" } },
    });
    render(<LiveRoleProfile roleId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: "Accept SQL" }));
    expect(await screen.findByText("Accepted")).toBeTruthy();
    expect(bcms.sent("PUT", `/job-roles/${ID}/skills/approval`)[0]!.body).toEqual({ skillIds: [OTHER], isApproved: true });
    await userEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    expect(await screen.findByRole("button", { name: "Approve and publish" })).toBeTruthy();
    // Locked while it is reviewed.
    expect(screen.queryByRole("button", { name: /Edit SQL|Add skill/ })).toBeNull();
  });

  it("generates from the title alone and shows the objective and job description the AI wrote", async () => {
    const blank = { ...role, overview: "", jobDescription: "", skills: [] };
    const written = { ...role, overview: "Designs and builds the data platform.", jobDescription: "Owns the pipelines and reports.", skills: role.skills };
    const bcms = fakeBcms({ [`GET /job-roles/${ID}`]: { jobRole: blank }, [`POST /job-roles/${ID}/profile/generate`]: { jobRole: written } });
    render(<LiveRoleProfile roleId={ID} />);
    const button = await screen.findByRole("button", { name: /Generate with AI/ });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    await userEvent.click(button);
    await waitFor(() => expect(bcms.sent("POST", `/job-roles/${ID}/profile/generate`)[0]?.body).toMatchObject({ overview: "", jobDescription: "" }));
    await waitFor(() => expect((screen.getByLabelText("Role objective") as HTMLTextAreaElement).value).toBe("Designs and builds the data platform."));
    expect((screen.getByLabelText("Job description") as HTMLTextAreaElement).value).toBe("Owns the pipelines and reports.");
    expect(toast.success).toHaveBeenCalledWith("Profile written. Review what the AI wrote above, and each skill.");
  });

  it("still needs a knowledge source to generate", async () => {
    fakeBcms({ [`GET /job-roles/${ID}`]: { jobRole: { ...role, skills: [], useInternalFramework: false, useIndustryStandards: false } } });
    render(<LiveRoleProfile roleId={ID} />);
    expect((await screen.findByRole("button", { name: /Generate with AI/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("To generate, choose at least one source.")).toBeTruthy();
  });

  it("asks before generating again, because the skills are replaced", async () => {
    const bcms = fakeBcms({ [`GET /job-roles/${ID}`]: { jobRole: role }, [`POST /job-roles/${ID}/profile/generate`]: { jobRole: { ...role, skills: [] } } });
    render(<LiveRoleProfile roleId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: /Generate again/ }));
    expect(bcms.calls.filter((c) => c.method === "POST")).toHaveLength(0);
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Replace them" }));
    await waitFor(() => expect(bcms.calls.at(-1)!.body).toMatchObject({ overview: "Builds things", useInternalFramework: true }));
  });

  it("hides approval from people without the permission", async () => {
    signIn({ permissions: ["structure.view", "structure.manage"] });
    fakeBcms({ [`GET /job-roles/${ID}`]: { jobRole: { ...role, status: "awaiting_review" } } });
    render(<LiveRoleProfile roleId={ID} />);
    expect(await screen.findByRole("button", { name: "Reopen to edit" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve and publish" })).toBeNull();
  });
});

describe("Master templates from BCMS", () => {
  it("adds a question with one correct answer", async () => {
    signIn({ portal: "platform_super_admin" });
    const template: AssessmentTemplate = { id: ID, name: "Planning basics", purpose: "", assessmentType: "KNOWLEDGE_TEST", roleFamily: "SALES", targetProficiency: "FOUNDATION", durationMinutes: 30, competencies: ["Planning"], status: "DRAFT", publishedAt: null, questionCount: 0 };
    const options = { assessmentTypes: [], roleFamilies: [], proficiencyLevels: [], responseTypes: [{ value: "MULTIPLE_CHOICE", label: "Multiple choice" }], difficultyLevels: [{ value: "INTERMEDIATE", label: "Intermediate" }] };
    const bcms = fakeBcms({
      [`GET /assessment-templates/${ID}`]: { template },
      "GET /assessment-templates/options": options,
      [`GET /assessment-templates/${ID}/questions`]: { questions: [] },
      [`POST /assessment-templates/${ID}/questions`]: { question: {} },
    });
    render(<LiveTemplate templateId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: /Add question/ }));
    const dialog = within(await screen.findByRole("dialog"));
    await userEvent.type(dialog.getByLabelText("Short title"), "First step");
    await userEvent.type(dialog.getByLabelText("Question"), "What comes first in a plan?");
    await userEvent.type(dialog.getByLabelText("Option 1"), "The goal");
    await userEvent.type(dialog.getByLabelText("Option 2"), "The budget");
    await userEvent.click(dialog.getByRole("button", { name: "Add question" }));
    expect(dialog.getByText("Mark the correct answer")).toBeTruthy();
    await userEvent.click(dialog.getByLabelText("Option 1 is correct"));
    await userEvent.click(dialog.getByRole("button", { name: "Add question" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(bcms.sent("POST", `/assessment-templates/${ID}/questions`)[0]!.body).toMatchObject({
      competency: "Planning", responseType: "MULTIPLE_CHOICE", options: [{ text: "The goal", isCorrect: true }, { text: "The budget", isCorrect: false }],
    });
  });
});

describe("Live or sample screens", () => {
  const both = <LiveSwitch live={<p>live</p>} sample={<p>sample</p>} />;
  it("shows the sample screens unless signed in through BCMS as oneself", () => {
    const { rerender } = render(both);
    expect(screen.getByText("sample")).toBeTruthy();
    vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
    rerender(<div>{both}</div>);
    expect(screen.getByText("live")).toBeTruthy();
    useSessionStore.getState().setUserId("user-sarah");
    rerender(both);
    expect(screen.getByText("sample")).toBeTruthy();
  });
});
