import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OrgAssessmentDetailsView } from "@/features/assessment-library/components/org-assessment-details-view";
import { OrgLibraryView } from "@/features/assessment-library/components/org-library-view";
import { ReviewView } from "@/features/assessment-library/components/review-view";
import type { BcmsMasterTemplate, BcmsOrgAssessment, BcmsQuestion } from "@/features/assessment-library/services/live-library";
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

/** BCMS with one assessment (and its questions), one master, and any extra answers. */
function bcmsWith(extra: Record<string, unknown> = {}, a = assessment()) {
  return fakeBcms({
    "GET /org-assessments": { assessments: [a], counts: {} },
    "GET /org-assessments/templates": { templates: [master] },
    [`GET /org-assessments/${ID}`]: { assessment: { ...a, questions: [question()] } },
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
    expect(within(row).queryByRole("button", { name: /Preview/ })).toBeNull();
    await userEvent.click(within(row).getByRole("button", { name: /Use template/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByText(/Linked role/)).toBeNull();
    await userEvent.clear(within(dialog).getByRole("textbox"));
    await userEvent.type(within(dialog).getByRole("textbox"), "Sales – Custom");
    await userEvent.click(within(dialog).getByRole("button", { name: "Create organisation copy" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/talent/library/${COPY}`));
    expect(bcms.sent("POST", "/org-assessments")[0]!.body).toEqual({ templateId: MASTER, name: "Sales – Custom" });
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
    });
  });
});

describe("An assessment from BCMS", () => {
  it("shows its questions and hides what BCMS does not have", async () => {
    bcmsWith();
    render(<OrgAssessmentDetailsView assessmentId={ID} />);
    expect(await screen.findByRole("button", { name: /Add Question/ })).toBeTruthy();
    await userEvent.click(screen.getByRole("tab", { name: "Items" }));
    expect(screen.getByText(/Prioritising calls/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Generate with AI/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Compare Versions/ })).toBeNull();
  });

  it("edits a question in BCMS with its answer key", async () => {
    const bcms = bcmsWith({ [`PATCH /org-assessments/${ID}/questions/${Q1}`]: { question: question({ title: "Prioritising customers" }) } });
    render(<OrgAssessmentDetailsView assessmentId={ID} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Items" }));
    await userEvent.click(screen.getByRole("button", { name: "Edit Prioritising calls" }));
    const dialog = screen.getByRole("dialog");
    // BCMS has no written responses.
    expect(within(within(dialog).getByLabelText("Response type")).queryByRole("option", { name: "Written response" })).toBeNull();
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

  it("changes an approved assessment through a draft copy", async () => {
    const approved = assessment({ status: "approved", submittedAt: "2026-12-02T09:00:00Z", decidedAt: "2026-12-03T09:00:00Z" });
    const bcms = bcmsWith({ [`POST /org-assessments/${ID}/copy`]: { assessment: assessment({ id: COPY, name: "Customer Service Screening (copy)" }) } }, approved);
    render(<OrgAssessmentDetailsView assessmentId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: /Customise \(new version\)/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/talent/library/${COPY}`));
    expect(bcms.sent("POST", `/org-assessments/${ID}/copy`)).toHaveLength(1);
  });
});

describe("Reviewing an assessment from BCMS", () => {
  const waiting = assessment({ status: "awaiting_approval", submittedAt: "2026-12-20T09:00:00Z" });

  it("approves the whole assessment, without item-by-item review", async () => {
    signIn("organisation_admin");
    const bcms = bcmsWith({ [`POST /org-assessments/${ID}/approve`]: { assessment: { ...waiting, status: "approved", decidedAt: "2026-12-20T10:00:00Z", questions: [question()] } } }, waiting);
    render(<ReviewView assessmentId={ID} />);
    const approve = await screen.findByRole("button", { name: /Approve and Publish/ });
    expect(screen.queryByLabelText("Review progress")).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: "Items" }));
    expect(screen.queryByRole("button", { name: /^Approve Q1/ })).toBeNull();
    expect(approve.hasAttribute("disabled")).toBe(false);
    await userEvent.click(approve);
    await waitFor(() => expect(bcms.sent("POST", `/org-assessments/${ID}/approve`)).toHaveLength(1));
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
