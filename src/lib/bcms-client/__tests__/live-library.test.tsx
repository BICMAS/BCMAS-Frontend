import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mockClient, renderWithAi } from "@/features/ai/testing";
import { AiBuilderView } from "@/features/assessment-library/components/ai-builder-view";
import { OrgAssessmentDetailsView } from "@/features/assessment-library/components/org-assessment-details-view";
import { OrgLibraryView } from "@/features/assessment-library/components/org-library-view";
import { ReviewView } from "@/features/assessment-library/components/review-view";
import {
  rubricFromBcms,
  rubricToBcms,
  type BcmsMasterTemplate,
  type BcmsOrgAssessment,
  type BcmsQuestion,
  type BcmsVersion,
} from "@/features/assessment-library/services/live-library";
import { leaveLiveLibrary } from "@/features/assessment-library/services/org-library";
import { useSessionStore } from "@/stores/session-store";

import { fakeBcms, refuse, type Call } from "./fake-bcms";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/talent/library",
  useRouter: () => ({ push, refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const ORG = "6f0a1b2c-3d4e-4f50-8a6b-7c8d9e0f1a2b";
const ME = "1a2b3c4d-5e6f-4a70-8b9c-0d1e2f3a4b5c";
const ID = "3c4d5e6f-7081-4a92-8d1e-2f3a4b5c6d7e";
const COPY = "4d5e6f70-8192-4aa3-9e2f-3a4b5c6d7e8f";
const MASTER = "5e6f7081-92a3-4ab4-8f3a-4b5c6d7e8f90";
const Q1 = "6f708192-a3b4-4bc5-9a4b-5c6d7e8f9a01";
const ROLE = "8a9b0c1d-2e3f-4a50-9b6c-7d8e9f0a1b23";

const question = (o: Partial<BcmsQuestion> = {}): BcmsQuestion => ({
  id: Q1,
  number: 1,
  title: "Prioritising calls",
  text: "Three customers call at once. Who do you help first?",
  responseType: "SITUATIONAL_JUDGEMENT",
  competency: "Customer focus",
  difficulty: "INTERMEDIATE",
  rubric: "",
  options: [
    { id: "a1", text: "The angriest customer", isCorrect: false },
    { id: "a2", text: "The one with the most urgent need", isCorrect: true },
  ],
  ...o,
});
const assessment = (o: Partial<BcmsOrgAssessment> = {}): BcmsOrgAssessment => ({
  id: ID,
  name: "Customer Service Screening",
  purpose: "Screens customer service applicants.",
  assessmentType: "SITUATIONAL_JUDGEMENT",
  roleFamily: "CUSTOMER_SERVICE",
  targetProficiency: "PROFICIENT",
  durationMinutes: 25,
  competencies: ["Customer focus"],
  passMark: null,
  status: "draft",
  returnNote: null,
  sourceTemplateId: null,
  submittedAt: null,
  decidedAt: null,
  createdAt: "2026-12-01T09:00:00Z",
  updatedAt: "2026-12-01T09:00:00Z",
  questionCount: 1,
  ...o,
});
const master: BcmsMasterTemplate = {
  id: MASTER,
  name: "Sales Executive – Core",
  purpose: "Core sales skills.",
  assessmentType: "KNOWLEDGE_TEST",
  roleFamily: "SALES",
  roleFamilyLabel: "Sales",
  targetProficiency: "PROFICIENT",
  durationMinutes: 30,
  competencies: ["Negotiation"],
  questionCount: 12,
};

/** An approved version as BCMS saved it. */
const saved = (version: number, o: Partial<BcmsVersion> = {}): BcmsVersion => {
  const a = assessment();
  return {
    name: a.name,
    purpose: a.purpose,
    assessmentType: a.assessmentType,
    roleFamily: a.roleFamily,
    targetProficiency: a.targetProficiency,
    durationMinutes: a.durationMinutes,
    competencies: a.competencies,
    passMark: a.passMark,
    version,
    current: false,
    questions: [question()],
    approvedBy: { id: ME, name: "Hana Malik" },
    approvedAt: `2026-12-0${version + 1}T09:00:00Z`,
    ...o,
  };
};

/** BCMS with one assessment (and its questions), one master, and any extra answers. */
function bcmsWith(extra: Record<string, unknown> = {}, a = assessment()) {
  return fakeBcms({
    "GET /org-assessments": { assessments: [a], counts: {} },
    "GET /org-assessments/templates": { templates: [master] },
    [`GET /org-assessments/${ID}`]: { assessment: { ...a, questions: [question()] } },
    "GET /job-roles": { jobRoles: [{ id: ROLE, title: "Sales Lead", isActive: true }] },
    ...extra,
  });
}

function signIn(portal: "hr_ld_admin" | "organisation_admin") {
  useSessionStore.getState().setLiveUser({
    id: `live-${ME}`,
    name: "Priya Shah",
    email: "me@acme.example",
    roleLabel: portal === "hr_ld_admin" ? "HRBP" : "HR Admin",
    portal,
    jobTitle: "",
    avatarUrl: "",
    organisationId: ORG,
    organisationName: "Acme",
    permissions: ["recruitment.view", "recruitment.manage", "recruitment.approve"],
    unreadNotifications: 0,
  });
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
  signIn("hr_ld_admin");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  useSessionStore.getState().clearLiveUser();
  leaveLiveLibrary();
});

describe("The organisation library from BCMS", () => {
  it("lists the organisation's assessments with their question counts, without the AI generator", async () => {
    bcmsWith();
    render(<OrgLibraryView />);
    const row = (await screen.findByText("Customer Service Screening")).closest("tr")!;
    expect(within(row).getByText("1")).toBeTruthy();
    expect(row.textContent).toContain("Organisation created");
    expect(screen.queryByRole("button", { name: /Generate with AI/ })).toBeNull();
  });

  it("says why when BCMS cannot load the library", async () => {
    fakeBcms({ "GET /org-assessments": refuse(500, "ERROR", "BCMS is having trouble") });
    render(<OrgLibraryView />);
    expect((await screen.findByRole("alert")).textContent).toContain("BCMS is having trouble");
  });

  it("copies a BCMS master into a new organisation draft", async () => {
    const bcms = bcmsWith({ "POST /org-assessments": { assessment: assessment({ id: COPY, name: "Sales – Custom", sourceTemplateId: MASTER }) } });
    render(<OrgLibraryView />);
    await userEvent.click(await screen.findByRole("tab", { name: "Browse BCMS Library" }));
    const row = screen.getByText("Sales Executive – Core").closest("tr")!;
    expect(row.textContent).toContain("12");
    await userEvent.click(within(row).getByRole("button", { name: /Use template/ }));
    const dialog = screen.getByRole("dialog");
    const name = within(dialog).getByLabelText("Name of your copy");
    await userEvent.clear(name);
    await userEvent.type(name, "Sales – Custom");
    await userEvent.type(within(dialog).getByLabelText("Linked role (optional)"), "Sales Lead");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create organisation copy" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/talent/library/${COPY}`));
    expect(bcms.sent("POST", "/org-assessments")[0]!.body).toEqual({ templateId: MASTER, name: "Sales – Custom", jobRoleIds: [ROLE] });
  });

  it("previews a BCMS master's questions before copying it", async () => {
    const bcms = bcmsWith({
      [`GET /org-assessments/templates/${MASTER}`]: {
        template: { ...master, questionCount: 1, questions: [question({ text: "A buyer asks for a discount. What do you say?" })] },
      },
    });
    render(<OrgLibraryView />);
    await userEvent.click(await screen.findByRole("tab", { name: "Browse BCMS Library" }));
    const row = screen.getByText("Sales Executive – Core").closest("tr")!;
    await userEvent.click(within(row).getByRole("button", { name: /Preview/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Candidate preview: Sales Executive – Core")).toBeTruthy();
    expect(within(dialog).queryByText(/^v/)).toBeNull();
    expect(within(dialog).getByText(/1 questions · about 30 minutes/)).toBeTruthy();
    await userEvent.click(within(dialog).getByRole("button", { name: /Start|Next/ }));
    expect(within(dialog).getByText("A buyer asks for a discount. What do you say?")).toBeTruthy();
    expect(within(dialog).getByText("The one with the most urgent need")).toBeTruthy();
    expect(bcms.sent("POST", "/org-assessments")).toHaveLength(0);
  });

  it("says why when a master cannot be previewed", async () => {
    const error = vi.spyOn(toast, "error");
    bcmsWith({ [`GET /org-assessments/templates/${MASTER}`]: refuse(404, "NOT_FOUND", "Template not found") });
    render(<OrgLibraryView />);
    await userEvent.click(await screen.findByRole("tab", { name: "Browse BCMS Library" }));
    const row = screen.getByText("Sales Executive – Core").closest("tr")!;
    await userEvent.click(within(row).getByRole("button", { name: /Preview/ }));
    await waitFor(() => expect(error).toHaveBeenCalledWith("Template not found"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("creates an assessment with BCMS's codes", async () => {
    const bcms = bcmsWith({ "POST /org-assessments": { assessment: assessment({ id: COPY }) } });
    render(<OrgLibraryView />);
    await userEvent.click(await screen.findByRole("button", { name: /Create Assessment/ }));
    const dialog = screen.getByRole("dialog");
    const [name, , competencies] = within(dialog).getAllByRole("textbox");
    await userEvent.type(name!, "Engineering Knowledge");
    await userEvent.type(within(dialog).getAllByRole("textbox")[1]!, "Checks engineering basics.");
    await userEvent.type(competencies!, "Safety, Maintenance");
    await userEvent.selectOptions(within(dialog).getByLabelText("Assessment type"), "knowledge_test");
    await userEvent.selectOptions(within(dialog).getByLabelText("Role family"), "Engineering");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create draft" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/talent/library/${COPY}`));
    expect(bcms.sent("POST", "/org-assessments")[0]!.body).toEqual({
      name: "Engineering Knowledge",
      purpose: "Checks engineering basics.",
      assessmentType: "KNOWLEDGE_TEST",
      roleFamily: "ENGINEERING",
      targetProficiency: "PROFICIENT",
      durationMinutes: 30,
      competencies: ["Safety", "Maintenance"],
      jobRoleIds: [],
    });
  });

  it("refuses a linked role that is not a BCMS job role", async () => {
    const bcms = bcmsWith();
    render(<OrgLibraryView />);
    await userEvent.click(await screen.findByRole("tab", { name: "Browse BCMS Library" }));
    await userEvent.click(within(screen.getByText("Sales Executive – Core").closest("tr")!).getByRole("button", { name: /Use template/ }));
    await userEvent.type(within(screen.getByRole("dialog")).getByLabelText("Linked role (optional)"), "Astronaut");
    await userEvent.click(screen.getByRole("button", { name: "Create organisation copy" }));
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    expect(bcms.sent("POST", "/org-assessments")).toHaveLength(0);
  });
});

describe("An assessment from BCMS", () => {
  it("shows its questions, its linked roles and the AI generator", async () => {
    bcmsWith({}, assessment({ jobRoles: [{ id: ROLE, title: "Sales Lead" }] }));
    render(<OrgAssessmentDetailsView assessmentId={ID} />);
    expect(await screen.findByRole("button", { name: /Add Question/ })).toBeTruthy();
    expect(screen.getByText(/Role: Sales Lead/)).toBeTruthy();
    await userEvent.click(screen.getByRole("tab", { name: "Items" }));
    expect(screen.getByText(/Prioritising calls/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Generate with AI/ }).getAttribute("href")).toBe(`/talent/library/${ID}/builder`);
  });

  it("shows where each question came from", async () => {
    const origins = [
      question({ origin: { kind: "template", source: "Sales Executive – Core Q01" } }),
      question({
        id: "7081a2b3-c4d5-4e6f-8a7b-9c0d1e2f3a4b",
        number: 2,
        title: "Handling objections",
        origin: { kind: "ai", model: "gpt-x", promptVersion: "design-v3", generatedAt: "2026-12-20T09:00:00Z", draftId: "d-1", source: "Negotiation L3" },
      }),
      question({ id: "8192b3c4-d5e6-4f70-9b8c-0d1e2f3a4b5c", number: 3, title: "Written by HR", origin: null }),
    ];
    fakeBcms({
      "GET /org-assessments": { assessments: [assessment()], counts: {} },
      "GET /org-assessments/templates": { templates: [master] },
      [`GET /org-assessments/${ID}`]: { assessment: { ...assessment({ questionCount: 3 }), questions: origins } },
      "GET /job-roles": { jobRoles: [] },
    });
    render(<OrgAssessmentDetailsView assessmentId={ID} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Items" }));
    expect(screen.getByText("From template")).toBeTruthy();
    expect(screen.getByText("Source: Sales Executive – Core Q01")).toBeTruthy();
    expect(screen.getByText("AI draft")).toBeTruthy();
    expect(screen.getByText(/Source: Negotiation L3 · gpt-x \(design-v3\)/)).toBeTruthy();
    expect(screen.getAllByText(/^Source:/)).toHaveLength(2);
  });

  it("changes the linked role with the draft's settings", async () => {
    const bcms = bcmsWith({ [`PATCH /org-assessments/${ID}`]: { assessment: { ...assessment({ jobRoles: [{ id: ROLE, title: "Sales Lead" }] }), questions: [question()] } } });
    render(<OrgAssessmentDetailsView assessmentId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: /Customise/ }));
    await userEvent.type(within(screen.getByRole("dialog")).getByLabelText("Linked role (optional)"), "Sales Lead");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(bcms.sent("PATCH", `/org-assessments/${ID}`)).toHaveLength(1));
    expect(bcms.sent("PATCH", `/org-assessments/${ID}`)[0]!.body).toMatchObject({ jobRoleIds: [ROLE] });
  });

  it("adds a written question with its marking guide", async () => {
    const written = question({ id: "7081a2b3-c4d5-4e6f-8a7b-9c0d1e2f3a4b", number: 2, title: "Handling a complaint", responseType: "WRITTEN", rubric: "1: Apologises\n3: Apologises and fixes it", options: [] });
    let questions = [question()];
    const bcms = bcmsWith({
      [`GET /org-assessments/${ID}`]: () => ({ assessment: { ...assessment(), questions } }),
      [`POST /org-assessments/${ID}/questions`]: () => {
        questions = [question(), written];
        return { question: written };
      },
    });
    render(<OrgAssessmentDetailsView assessmentId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: /Add Question/ }));
    const dialog = screen.getByRole("dialog");
    await userEvent.selectOptions(within(dialog).getByLabelText("Response type"), "case_response");
    await userEvent.type(within(dialog).getByLabelText("Short title"), "Handling a complaint");
    await userEvent.type(within(dialog).getByLabelText("Question text"), "A customer complains. What do you do?");
    const levels = within(dialog).getAllByRole("textbox").slice(-4);
    await userEvent.type(levels[0]!, "Apologises");
    await userEvent.type(levels[2]!, "Apologises and fixes it");
    await userEvent.click(within(dialog).getByRole("button", { name: /Save question/ }));
    await waitFor(() => expect(bcms.sent("POST", `/org-assessments/${ID}/questions`)).toHaveLength(1));
    expect(bcms.sent("POST", `/org-assessments/${ID}/questions`)[0]!.body).toMatchObject({
      title: "Handling a complaint",
      responseType: "WRITTEN",
      rubric: "1: Apologises\n3: Apologises and fixes it",
      options: [],
    });
    await userEvent.click(screen.getByRole("tab", { name: "Items" }));
    expect(await screen.findByText(/Handling a complaint/)).toBeTruthy();
  });

  it("edits a question in BCMS with its answer key", async () => {
    const bcms = bcmsWith({ [`PATCH /org-assessments/${ID}/questions/${Q1}`]: { question: question({ title: "Prioritising customers" }) } });
    render(<OrgAssessmentDetailsView assessmentId={ID} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Items" }));
    await userEvent.click(screen.getByRole("button", { name: "Edit Prioritising calls" }));
    const dialog = screen.getByRole("dialog");
    expect(within(within(dialog).getByLabelText("Response type")).getByRole("option", { name: "Written response" })).toBeTruthy();
    const title = within(dialog).getByLabelText("Short title");
    await userEvent.clear(title);
    await userEvent.type(title, "Prioritising customers");
    await userEvent.click(within(dialog).getByRole("button", { name: /Save question/ }));
    await waitFor(() => expect(bcms.sent("PATCH", `/org-assessments/${ID}/questions/${Q1}`)).toHaveLength(1));
    expect(bcms.sent("PATCH", `/org-assessments/${ID}/questions/${Q1}`)[0]!.body).toEqual({
      title: "Prioritising customers",
      text: "Three customers call at once. Who do you help first?",
      responseType: "SITUATIONAL_JUDGEMENT",
      competency: "Customer focus",
      difficulty: "INTERMEDIATE",
      options: [
        { text: "The angriest customer", isCorrect: false },
        { text: "The one with the most urgent need", isCorrect: true },
      ],
    });
  });

  it("removes a question from BCMS", async () => {
    const bcms = bcmsWith({ [`DELETE /org-assessments/${ID}/questions/${Q1}`]: () => new Response(null, { status: 204 }) });
    render(<OrgAssessmentDetailsView assessmentId={ID} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Items" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove Prioritising calls" }));
    await waitFor(() => expect(bcms.sent("DELETE", `/org-assessments/${ID}/questions/${Q1}`)).toHaveLength(1));
  });

  it("moves a question down, sending BCMS the new order", async () => {
    const Q2 = "7081a2b3-c4d5-4e6f-8a7b-9c0d1e2f3a4b";
    const second = question({ id: Q2, number: 2, title: "Handling a refund" });
    let order = [question(), second];
    const bcms = bcmsWith({
      [`GET /org-assessments/${ID}`]: () => ({ assessment: { ...assessment(), questions: order } }),
      [`PUT /org-assessments/${ID}/questions/order`]: (call: Call) => {
        const ids = (call.body as { questionIds: string[] }).questionIds;
        order = ids.map((id, i) => ({ ...[question(), second].find((q) => q.id === id)!, number: i + 1 }));
        return { questions: order };
      },
    });
    render(<OrgAssessmentDetailsView assessmentId={ID} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Items" }));
    expect((screen.getByRole("button", { name: "Move Prioritising calls up" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Move Handling a refund down" }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Move Prioritising calls down" }));
    await waitFor(() => expect(bcms.sent("PUT", `/org-assessments/${ID}/questions/order`)[0]?.body).toEqual({ questionIds: [Q2, Q1] }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Move Handling a refund up" }) as HTMLButtonElement).disabled).toBe(true));
  });

  it("submits the draft for approval", async () => {
    const bcms = bcmsWith({ [`POST /org-assessments/${ID}/submit`]: { assessment: { ...assessment({ status: "awaiting_approval", submittedAt: "2026-12-20T09:00:00Z" }), questions: [question()] } } });
    render(<OrgAssessmentDetailsView assessmentId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: /Submit for Approval/ }));
    await waitFor(() => expect(bcms.sent("POST", `/org-assessments/${ID}/submit`)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Submit for Approval/ })).toBeNull());
  });

  it("revises an approved assessment as its next version, keeping the approved one in use", async () => {
    const approved = assessment({ status: "approved", version: 1, submittedAt: "2026-12-02T09:00:00Z", decidedAt: "2026-12-03T09:00:00Z" });
    const bcms = bcmsWith(
      {
        [`GET /org-assessments/${ID}/versions/1`]: { version: saved(1, { current: true }) },
        [`POST /org-assessments/${ID}/revise`]: { assessment: { ...approved, status: "draft", revising: true, updatedAt: "2026-12-20T09:00:00Z", questions: [question()] } },
      },
      approved,
    );
    render(<OrgAssessmentDetailsView assessmentId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: /Customise \(new version\)/ }));
    await waitFor(() => expect(bcms.sent("POST", `/org-assessments/${ID}/revise`)).toHaveLength(1));
    expect(await screen.findByText("In use: v1")).toBeTruthy();
    const viewing = screen.getByLabelText("Viewing version") as HTMLSelectElement;
    expect([...viewing.options].map((o) => o.textContent)).toEqual(["v2 · Draft", "v1 · Approved / Active"]);
    expect(screen.getByRole("button", { name: /Submit for Approval/ })).toBeTruthy();
    expect(bcms.sent("POST", `/org-assessments/${ID}/copy`)).toHaveLength(0);
  });

  it("discards a revision, going back to the approved version", async () => {
    const revising = assessment({ status: "draft", version: 1, revising: true, decidedAt: "2026-12-03T09:00:00Z", name: "Screening (changed)" });
    const approved = assessment({ status: "approved", version: 1, decidedAt: "2026-12-03T09:00:00Z" });
    const bcms = bcmsWith(
      {
        [`GET /org-assessments/${ID}/versions/1`]: { version: saved(1, { current: true }) },
        [`POST /org-assessments/${ID}/discard-revision`]: { assessment: { ...approved, questions: [question()] } },
      },
      revising,
    );
    render(<OrgAssessmentDetailsView assessmentId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: /Discard Draft/ }));
    await waitFor(() => expect(bcms.sent("POST", `/org-assessments/${ID}/discard-revision`)).toHaveLength(1));
    expect(bcms.sent("DELETE", `/org-assessments/${ID}`)).toHaveLength(0);
    // The assessment stays, back on its approved version.
    expect(push).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("button", { name: /Submit for Approval/ })).toBeNull());
    expect(await screen.findByRole("button", { name: /Customise \(new version\)/ })).toBeTruthy();
  });

  it("deletes a draft that was never approved", async () => {
    const bcms = bcmsWith({ [`DELETE /org-assessments/${ID}`]: null });
    render(<OrgAssessmentDetailsView assessmentId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: /Discard Draft/ }));
    await waitFor(() => expect(bcms.sent("DELETE", `/org-assessments/${ID}`)).toHaveLength(1));
    expect(bcms.sent("POST", `/org-assessments/${ID}/discard-revision`)).toHaveLength(0);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/talent/library"));
  });

  it("shows every approved version, read from BCMS", async () => {
    const approved = assessment({ status: "approved", version: 2, decidedAt: "2026-12-03T09:00:00Z", name: "Customer Service Screening v2" });
    bcmsWith(
      {
        [`GET /org-assessments/${ID}/versions/1`]: { version: saved(1, { name: "Customer Service Screening v1" }) },
        [`GET /org-assessments/${ID}/versions/2`]: { version: saved(2, { current: true, name: "Customer Service Screening v2" }) },
      },
      approved,
    );
    render(<OrgAssessmentDetailsView assessmentId={ID} />);
    const viewing = (await screen.findByLabelText("Viewing version")) as HTMLSelectElement;
    expect([...viewing.options].map((o) => o.textContent)).toEqual(["v2 · Approved / Active", "v1 · Superseded"]);
    await userEvent.selectOptions(viewing, "1");
    expect(await screen.findByRole("heading", { name: "Customer Service Screening v1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Compare Versions/ })).toBeTruthy();
  });

  it("withdraws a submitted assessment back to draft", async () => {
    const waiting = assessment({ status: "awaiting_approval", submittedAt: "2026-12-20T09:00:00Z" });
    const bcms = bcmsWith({ [`POST /org-assessments/${ID}/withdraw`]: { assessment: { ...assessment(), questions: [question()] } } }, waiting);
    render(<OrgAssessmentDetailsView assessmentId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: /Withdraw from Review/ }));
    await waitFor(() => expect(bcms.sent("POST", `/org-assessments/${ID}/withdraw`)).toHaveLength(1));
    expect(await screen.findByRole("button", { name: /Submit for Approval/ })).toBeTruthy();
  });
});

describe("The AI Assessment Builder with BCMS", () => {
  /** The mock AI design for a role, with the BCMS role's skills set to two of its competencies. */
  async function builderSetup(
    a = assessment(),
    extra: Record<string, unknown> | ((names: string[]) => Record<string, unknown>) = {},
  ) {
    const client = mockClient("user-priya");
    const envelope = await client.designAssessment({ role_id: "role-ssa", questions_per_competency: 1 });
    const [first, second] = envelope.draft.payload.competencies;
    const design = vi.spyOn(client, "designAssessment").mockResolvedValue(envelope);
    const more = typeof extra === "function" ? extra([first!.skill_name, second!.skill_name]) : extra;
    const bcms = bcmsWith(
      {
        "GET /job-roles": {
          jobRoles: [
            { id: ROLE, title: "Sales Lead", status: "published", isActive: true, department: { id: "d1", name: "Sales" } },
            { id: "9b0c1d2e-3f40-4a51-8c6d-7e8f9a0b1c2d", title: "Not profiled yet", status: "draft", isActive: true, department: null },
          ],
        },
        [`GET /job-roles/${ROLE}`]: {
          jobRole: {
            title: "Sales Lead",
            skills: [
              { name: first!.skill_name, category: "technical", requiredLevel: 4, isApproved: true },
              { name: second!.skill_name, category: "behavioural", requiredLevel: null, isApproved: true },
            ],
          },
        },
        [`PATCH /org-assessments/${ID}`]: { assessment: a },
        [`POST /org-assessments/${ID}/questions`]: { question: question() },
        [`POST /org-assessments/${ID}/submit`]: { assessment: { ...a, status: "awaiting_approval" } },
        ...more,
      },
      a,
    );
    return { client, design, bcms, names: [first!.skill_name, second!.skill_name] };
  }

  it("builds against BCMS's profiled roles and saves the chosen drafts as questions", async () => {
    const user = userEvent.setup();
    const { client, design, bcms, names } = await builderSetup();
    renderWithAi(<AiBuilderView assessmentId={ID} />, client);
    const roles = await screen.findByLabelText("Approved role profile");
    expect(within(roles).getAllByRole("option").map((o) => o.textContent)).toEqual(["Sales Lead · Sales"]);

    await user.click(screen.getByRole("tab", { name: "Generate" }));
    await user.click(await screen.findByRole("button", { name: "Generate Draft Items" }));
    expect(design.mock.calls[0]![0]).toMatchObject({ role_id: ROLE });
    const list = await screen.findByRole("list", { name: "Draft items" });
    // Only the role's own competencies are chosen.
    expect(within(list).getAllByText(/is not in the selected role profile/).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Save Draft (2)" }));

    await waitFor(() => expect(bcms.sent("POST", `/org-assessments/${ID}/questions`)).toHaveLength(2));
    expect(bcms.sent("PATCH", `/org-assessments/${ID}`)[0]?.body).toEqual({ competencies: ["Customer focus", ...names], jobRoleIds: [ROLE] });
    const bodies = bcms.sent("POST", `/org-assessments/${ID}/questions`).map((c) => c.body as { competency: string; responseType: string });
    expect(bodies.map((b) => b.competency).sort()).toEqual([...names].sort());
    expect(bodies.every((b) => ["SITUATIONAL_JUDGEMENT", "WRITTEN"].includes(b.responseType))).toBe(true);
    // Each question keeps where it came from: the AI model, prompt version, date and draft.
    for (const body of bcms.sent("POST", `/org-assessments/${ID}/questions`).map((c) => c.body as { origin?: Record<string, string> })) {
      expect(body.origin).toMatchObject({ kind: "ai", model: expect.any(String), draftId: expect.any(String) });
      expect(new Date(body.origin!.generatedAt!).toISOString()).toBe(body.origin!.generatedAt);
    }
    await waitFor(() => expect(screen.queryByRole("list", { name: "Draft items" })).toBeNull());
  });

  it("recommends BCMS templates for the role and adds their matching questions", async () => {
    const user = userEvent.setup();
    const OTHER = "7081a2b3-c4d5-4e6f-8a7b-8c9d0e1f2a3b";
    const { client, bcms, names } = await builderSetup(assessment(), ([first]) => {
      const matching = { ...master, competencies: [first!, "Negotiation"], questionCount: 2 };
      const unrelated = { ...master, id: OTHER, name: "Finance – Core", competencies: ["Budgeting"] };
      return {
        "GET /org-assessments/templates": { templates: [unrelated, matching] },
        [`GET /org-assessments/templates/${MASTER}`]: {
          template: {
            ...matching,
            questions: [
              question({ number: 1, competency: first!, text: "How do you handle the first call of the day?" }),
              question({ number: 2, competency: "Negotiation", text: "A buyer asks for a discount." }),
            ],
          },
        },
      };
    });
    renderWithAi(<AiBuilderView assessmentId={ID} />, client);
    await user.click(await screen.findByRole("tab", { name: "Template" }));
    await user.click(await screen.findByRole("button", { name: "Recommend Templates" }));

    const list = await screen.findByRole("list", { name: "Recommended templates" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByText("Sales Executive – Core")).toBeTruthy();
    expect(within(list).queryByText(/^ ?v/)).toBeNull();
    expect(within(list).getByText(/with 1 ready-made question\./)).toBeTruthy();
    // Only the templates that cover the role are read.
    expect(bcms.sent("GET", `/org-assessments/templates/${OTHER}`)).toHaveLength(0);

    await user.click(within(list).getByRole("button", { name: "Add matching questions" }));
    const drafts = await screen.findByRole("list", { name: "Draft items" });
    expect(within(drafts).getByText("How do you handle the first call of the day?")).toBeTruthy();
    expect(within(drafts).queryByText("A buyer asks for a discount.")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save Draft (1)" }));
    await waitFor(() => expect(bcms.sent("POST", `/org-assessments/${ID}/questions`)).toHaveLength(1));
    expect(bcms.sent("POST", `/org-assessments/${ID}/questions`)[0]!.body).toMatchObject({
      text: "How do you handle the first call of the day?",
      competency: names[0],
      origin: { kind: "template", source: "BCMS master Sales Executive – Core · Q1" },
    });
  });

  it("says why when the recommended templates cannot be read", async () => {
    const user = userEvent.setup();
    const { client } = await builderSetup(assessment(), ([first]) => ({
      "GET /org-assessments/templates": { templates: [{ ...master, competencies: [first!] }] },
      [`GET /org-assessments/templates/${MASTER}`]: refuse(404, "NOT_FOUND", "Template not found"),
    }));
    const error = vi.spyOn(toast, "error");
    renderWithAi(<AiBuilderView assessmentId={ID} />, client);
    await user.click(await screen.findByRole("tab", { name: "Template" }));
    await user.click(await screen.findByRole("button", { name: "Recommend Templates" }));
    await waitFor(() => expect(error).toHaveBeenCalledWith("Could not load the templates' questions from BCMS."));
    expect(screen.queryByRole("list", { name: "Recommended templates" })).toBeNull();
    expect(screen.getByRole("button", { name: "Recommend Templates" })).toBeTruthy();
  });

  it("saves and sends the draft for review", async () => {
    const user = userEvent.setup();
    const { client, bcms } = await builderSetup(assessment({ jobRoles: [{ id: ROLE, title: "Sales Lead" }], competencies: [] }));
    renderWithAi(<AiBuilderView assessmentId={ID} />, client);
    await user.click(await screen.findByRole("tab", { name: "Generate" }));
    await user.click(await screen.findByRole("button", { name: "Generate Draft Items" }));
    await screen.findByRole("list", { name: "Draft items" });
    await user.click(screen.getByRole("button", { name: /Save and Send for Review/ }));
    await waitFor(() => expect(bcms.sent("POST", `/org-assessments/${ID}/submit`)).toHaveLength(1));
    // Already linked, and with no competencies BCMS takes any: nothing to change first.
    expect(bcms.sent("PATCH", `/org-assessments/${ID}`)).toHaveLength(0);
    expect(bcms.sent("POST", `/org-assessments/${ID}/questions`)).toHaveLength(2);
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/talent/library/${ID}`));
  });

  it("starts a new version of an approved assessment before adding drafts", async () => {
    const user = userEvent.setup();
    const approved = assessment({ status: "approved", version: 1 });
    const { client, bcms } = await builderSetup(approved, {
      [`GET /org-assessments/${ID}/versions/1`]: { version: saved(1) },
      [`POST /org-assessments/${ID}/revise`]: { assessment: { ...approved, status: "draft", revising: true, version: 1 } },
    });
    renderWithAi(<AiBuilderView assessmentId={ID} />, client);
    await user.click(await screen.findByRole("button", { name: "Start a new draft version" }));
    await waitFor(() => expect(bcms.sent("POST", `/org-assessments/${ID}/revise`)).toHaveLength(1));
  });
});

describe("Reviewing an assessment from BCMS", () => {
  const waiting = assessment({ status: "awaiting_approval", submittedAt: "2026-12-20T09:00:00Z" });

  it("approves each question in BCMS, then the whole assessment", async () => {
    signIn("organisation_admin");
    let review: BcmsQuestion["review"] = null;
    const bcms = bcmsWith(
      {
        [`GET /org-assessments/${ID}`]: () => ({ assessment: { ...waiting, questions: [question({ review })] } }),
        [`POST /org-assessments/${ID}/questions/${Q1}/review`]: (call: Call) => {
          review = { ...(call.body as { decision: "approved" }), comment: null, reviewer: { id: ME, name: "Priya Shah" }, at: "2026-12-20T10:00:00Z" };
          return { question: question({ review }) };
        },
        [`POST /org-assessments/${ID}/approve`]: { assessment: { ...waiting, status: "approved", version: 1, decidedAt: "2026-12-20T10:00:00Z", questions: [question()] } },
        [`GET /org-assessments/${ID}/versions/1`]: { version: saved(1, { current: true }) },
      },
      waiting,
    );
    render(<ReviewView assessmentId={ID} />);
    const approve = await screen.findByRole("button", { name: /Approve and Publish/ });
    expect(screen.getByLabelText("Review progress").textContent).toContain("0 of 1 items approved");
    expect(approve.hasAttribute("disabled")).toBe(true);
    await userEvent.click(screen.getByRole("tab", { name: "Items" }));
    await userEvent.click(screen.getByRole("button", { name: "Approve Q1" }));
    await waitFor(() => expect(bcms.sent("POST", `/org-assessments/${ID}/questions/${Q1}/review`)[0]?.body).toEqual({ decision: "approved" }));
    await waitFor(() => expect(screen.getByLabelText("Review progress").textContent).toContain("1 of 1 items approved"));
    await userEvent.click(screen.getByRole("button", { name: /Approve and Publish/ }));
    await waitFor(() => expect(bcms.sent("POST", `/org-assessments/${ID}/approve`)).toHaveLength(1));
  });

  it("returns a question with the reviewer's comment", async () => {
    signIn("organisation_admin");
    const bcms = bcmsWith({ [`POST /org-assessments/${ID}/questions/${Q1}/review`]: { question: question() } }, waiting);
    render(<ReviewView assessmentId={ID} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Items" }));
    await userEvent.click(screen.getByRole("button", { name: "Return Q1" }));
    await userEvent.type(within(screen.getByRole("dialog")).getByRole("textbox"), "Make option B less obvious.");
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Return item" }));
    await waitFor(() =>
      expect(bcms.sent("POST", `/org-assessments/${ID}/questions/${Q1}/review`)[0]?.body).toEqual({ decision: "returned", comment: "Make option B less obvious." }),
    );
  });

  it("returns it to the author with a comment", async () => {
    signIn("organisation_admin");
    const bcms = bcmsWith({
      [`POST /org-assessments/${ID}/return`]: (call: Call) => ({
        assessment: { ...waiting, status: "returned", returnNote: (call.body as { note: string }).note, decidedAt: "2026-12-20T10:00:00Z", questions: [question()] },
      }),
    }, waiting);
    render(<ReviewView assessmentId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: /Return for Changes/ }));
    await userEvent.type(within(screen.getByRole("dialog")).getByRole("textbox"), "Add a question on complaints.");
    await userEvent.click(screen.getByRole("button", { name: "Return to draft" }));
    await waitFor(() => expect(bcms.sent("POST", `/org-assessments/${ID}/return`)[0]?.body).toEqual({ note: "Add a question on complaints." }));
  });
});

describe("Written question marking guides", () => {
  it("keeps the scored levels through BCMS's text", () => {
    const levels = [
      { score: 1, descriptor: "Apologises" },
      { score: 3, descriptor: "Apologises and fixes it" },
    ];
    expect(rubricToBcms([...levels, { score: 4, descriptor: " " }])).toBe("1: Apologises\n3: Apologises and fixes it");
    expect(rubricFromBcms(rubricToBcms(levels))).toEqual(levels);
    expect(rubricFromBcms("Look for a clear plan and an apology.")).toEqual([{ score: 5, descriptor: "Look for a clear plan and an apology." }]);
  });
});
