import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mockClient, renderWithAi } from "@/features/ai/testing";
import { CandidateProfileView } from "@/features/recruitment/components/candidate-profile-view";
import { CvBankView } from "@/features/recruitment/components/cv-bank-view";
import { VacancyApprovalView } from "@/features/recruitment/components/hiring-manager-views";
import { CandidateReportView, ShortlistView } from "@/features/recruitment/components/hiring-review-views";
import { VacancyListView } from "@/features/recruitment/components/vacancy-list-view";
import { VacancyView } from "@/features/recruitment/components/vacancy-view";
import {
  applicationFromBcms,
  vacancyFromBcms,
  type BcmsApplication,
  type BcmsCandidateAssessment,
  type BcmsCvAnalysis,
  type BcmsCvEntry,
  type BcmsHiringDecision,
  type BcmsInterview,
  type BcmsVacancy,
} from "@/features/recruitment/services/live-recruitment";
import { extractCvText } from "@/features/recruitment/services/cv-text";
import { leaveLiveRecords, putLiveRecord, recruitmentStore } from "@/features/recruitment/services/vacancies";
import { useSessionStore } from "@/stores/session-store";

import { fakeBcms, refuse, type Call } from "./fake-bcms";

vi.mock("@/features/recruitment/services/cv-text", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/recruitment/services/cv-text")>();
  return { ...actual, extractCvText: vi.fn(actual.extractCvText) };
});

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));

const push = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/talent/vacancies",
  useRouter: () => ({ push, refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const ORG = "6f0a1b2c-3d4e-4f50-8a6b-7c8d9e0f1a2b";
const ME = "1a2b3c4d-5e6f-4a70-8b9c-0d1e2f3a4b5c";
const HM = "2b3c4d5e-6f70-4a81-9c0d-1e2f3a4b5c6d";
const VAC = "3c4d5e6f-7081-4a92-8d1e-2f3a4b5c6d7e";
const APP = "4d5e6f70-8192-4aa3-9e2f-3a4b5c6d7e8f";
const CV = "5e6f7081-92a3-4ab4-8f3a-4b5c6d7e8f90";
const ASSESSMENT = "6f708192-a3b4-4bc5-9a4b-5c6d7e8f9a01";
const ROLE = "8a9b0c1d-2e3f-4a50-9b6c-7d8e9f0a1b23";
const CV_TEXT =
  "Kemi Lawal. Field sales lead in Lagos for six years. I negotiated annual trading terms with key distributors and coached a team of eight.";
/** The role BCMS gives for the CV checks, and the CV file itself. */
const roleAndCv = (cvPath: string) => ({
  [`GET /job-roles/${ROLE}`]: {
    jobRole: { title: "Field Sales Lead", skills: [{ name: "Negotiation", category: "technical", requiredLevel: 3, isApproved: true }] },
  },
  [`GET ${cvPath}`]: () => new Response(new Blob(["%PDF"], { type: "application/pdf" })),
});

const vacancy = (o: Partial<BcmsVacancy> = {}): BcmsVacancy => ({
  id: VAC,
  title: "Field Sales Lead",
  description: "Leads the Lagos field sales team.",
  location: "Lagos",
  employmentType: "full_time",
  openings: 1,
  closingDate: "2999-01-31",
  status: "approved",
  returnNote: null,
  jobRole: null,
  department: { id: "d1", name: "Sales" },
  assessment: { id: ASSESSMENT, name: "Sales aptitude", status: "approved", durationMinutes: 30, passMark: 60 },
  hiringManager: { id: HM, name: "Hana Malik" },
  createdBy: { id: ME, name: "Priya Shah" },
  submittedAt: "2026-12-01T09:00:00Z",
  decidedAt: "2026-12-02T09:00:00Z",
  publishedAt: null,
  closedAt: null,
  createdAt: "2026-11-30T09:00:00Z",
  ...o,
});
const application = (o: Partial<BcmsApplication> = {}): BcmsApplication => ({
  id: APP,
  vacancy: { id: VAC, title: "Field Sales Lead" },
  fullName: "Kemi Lawal",
  email: "kemi@example.com",
  phone: null,
  status: "new",
  assessmentScore: null,
  hasCv: true,
  appliedAt: "2026-12-10T09:00:00Z",
  updatedAt: "2026-12-10T09:00:00Z",
  ...o,
});
const entry = (o: Partial<BcmsCvEntry> = {}): BcmsCvEntry => ({
  id: CV,
  fullName: "Tunde Bello",
  email: "tunde@example.com",
  phone: null,
  skills: ["Negotiation"],
  notes: "",
  cvFileName: "Tunde_CV.pdf",
  source: "hr",
  consentAt: "2026-12-01T09:00:00Z",
  consentUntil: "2027-12-01T09:00:00Z",
  lastInvitedAt: null,
  createdAt: "2026-12-01T09:00:00Z",
  ...o,
});
const page = { page: 1, pageSize: 100, total: 1, totalPages: 1 };

/** BCMS with one vacancy, one candidate and one CV, plus any extra answers. */
function bcmsWith(extra: Record<string, unknown> = {}, v = vacancy()) {
  return fakeBcms({
    "GET /vacancies": { vacancies: [v], pagination: page },
    "GET /applications": { applications: [application()], pagination: page },
    "GET /cv-bank": { entries: [entry()], pagination: page },
    "GET /users": { users: [] },
    ...extra,
  });
}

function signIn(portal: "hr_ld_admin" | "line_manager", permissions: string[]) {
  useSessionStore.getState().setLiveUser({
    id: `live-${portal === "line_manager" ? HM : ME}`,
    name: portal === "line_manager" ? "Hana Malik" : "Priya Shah",
    email: "me@acme.example",
    roleLabel: portal === "line_manager" ? "Line Manager" : "HRBP",
    portal,
    jobTitle: "",
    avatarUrl: "",
    organisationId: ORG,
    organisationName: "Acme",
    permissions,
    unreadNotifications: 0,
  });
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
  signIn("hr_ld_admin", ["recruitment.view", "recruitment.manage"]);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  useSessionStore.getState().clearLiveUser();
  leaveLiveRecords();
});

describe("Vacancies from BCMS", () => {
  it("lists the organisation's vacancies, reading every page", async () => {
    const bcms = bcmsWith();
    render(<VacancyListView />);
    const row = (await screen.findByText("Field Sales Lead")).closest("tr")!;
    expect(row.textContent).toContain("Sales");
    expect(row.textContent).toContain("Priya Shah");
    expect(bcms.calls.find((c) => c.path.startsWith("/vacancies"))!.path).toBe("/vacancies?page=1&pageSize=100");
  });

  it("says why when BCMS cannot load recruitment, and tries again", async () => {
    let fail = true;
    fakeBcms({
      "GET /vacancies": () => (fail ? refuse(500, "ERROR", "BCMS is having trouble") : { vacancies: [vacancy()], pagination: page }),
      "GET /applications": { applications: [], pagination: page },
      "GET /cv-bank": { entries: [], pagination: page },
    });
    render(<VacancyListView />);
    expect((await screen.findByRole("alert")).textContent).toContain("BCMS is having trouble");
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByText("Field Sales Lead")).toBeTruthy();
  });

  it("publishes an approved vacancy in BCMS", async () => {
    const bcms = bcmsWith({ [`POST /vacancies/${VAC}/publish`]: { vacancy: vacancy({ status: "published", publishedAt: "2026-12-20T09:00:00Z" }) } });
    render(<VacancyView vacancyId={VAC} />);
    await userEvent.click(await screen.findByRole("button", { name: /Publish Vacancy/ }));
    await waitFor(() => expect(bcms.sent("POST", `/vacancies/${VAC}/publish`)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Publish Vacancy/ })).toBeNull());
    expect(screen.getByRole("button", { name: /Pause/ })).toBeTruthy();
  });

  it("deletes a draft vacancy in BCMS and goes back to the list", async () => {
    const bcms = bcmsWith({ [`DELETE /vacancies/${VAC}`]: () => new Response(null, { status: 204 }) }, vacancy({ status: "draft", decidedAt: null, submittedAt: null }));
    render(<VacancyView vacancyId={VAC} />);
    await userEvent.click(await screen.findByRole("button", { name: /Delete Draft/ }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Delete/ }));
    await waitFor(() => expect(bcms.sent("DELETE", `/vacancies/${VAC}`)).toHaveLength(1));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/talent/vacancies"));
  });

  it("closes a vacancy in BCMS with HR's reason", async () => {
    const bcms = bcmsWith(
      {
        [`POST /vacancies/${VAC}/close`]: {
          vacancy: vacancy({ status: "closed", publishedAt: "2026-12-05T09:00:00Z", closedAt: "2026-12-20T09:00:00Z", closeReason: "Filled internally." }),
        },
      },
      vacancy({ status: "published", publishedAt: "2026-12-05T09:00:00Z" }),
    );
    render(<VacancyView vacancyId={VAC} />);
    await userEvent.click(await screen.findByRole("button", { name: /^Close$/ }));
    await userEvent.type(within(screen.getByRole("dialog")).getByRole("textbox"), "Filled internally.");
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close vacancy" }));
    await waitFor(() => expect(bcms.sent("POST", `/vacancies/${VAC}/close`)[0]?.body).toEqual({ reason: "Filled internally." }));
  });

  it("reads the interview stage, camera, consent wording and close reason from BCMS", () => {
    const v = vacancyFromBcms(
      vacancy({
        status: "closed",
        closedAt: "2026-12-20T09:00:00Z",
        closeReason: "Filled internally.",
        consentText: null,
        defaultConsentText: "I agree to BCMS keeping my details.",
        camera: "required",
        interview: { enabled: true, passMark: 70, questionSet: { id: "q1", name: "Sales interview", status: "approved", version: 3 } },
      }),
      ORG,
    );
    expect(v.stages.interview).toEqual({ enabled: true, threshold: 70, questionSet: expect.objectContaining({ assessmentId: "q1", version: "3" }) });
    expect(v.camera).toBe("required");
    expect(v.consentText).toBe("I agree to BCMS keeping my details.");
    expect(v.history.find((e) => e.action === "Closed")?.note).toBe("Filled internally.");
    expect(vacancyFromBcms(vacancy({ consentText: "Our own wording." }), ORG).consentText).toBe("Our own wording.");
  });

  it("reads a referral and BCMS's human review outcome", () => {
    const a = applicationFromBcms(
      application({
        status: "assessed",
        assessmentScore: 40,
        outcome: "human_review",
        passed: false,
        referral: { reason: "Had a power cut.", by: { id: ME, name: "Priya Shah" }, at: "2026-12-20T09:00:00Z" },
      }),
      ORG,
    );
    expect(a.stage).toBe("human_review");
    expect(a.proposedOutcome?.referral).toEqual({ by: "Priya Shah", at: "2026-12-20T09:00:00Z", reason: "Had a power cut." });
  });

  it("offers Delete Draft only for a draft", async () => {
    bcmsWith();
    render(<VacancyView vacancyId={VAC} />);
    await screen.findByRole("button", { name: /Publish Vacancy/ });
    expect(screen.queryByRole("button", { name: /Delete Draft/ })).toBeNull();
  });

  it("lets the Hiring Manager return a vacancy with a comment", async () => {
    signIn("line_manager", ["recruitment.view", "recruitment.approve"]);
    const waiting = vacancy({ status: "awaiting_approval", decidedAt: null });
    const bcms = bcmsWith({ [`POST /vacancies/${VAC}/return`]: { vacancy: vacancy({ status: "returned", returnNote: "Add the salary band." }) } }, waiting);
    render(<VacancyApprovalView vacancyId={VAC} />);
    await userEvent.click(await screen.findByRole("button", { name: /Return for Changes/ }));
    await userEvent.type(screen.getByRole("textbox"), "Add the salary band.");
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Return/ }));
    await waitFor(() => expect(bcms.sent("POST", `/vacancies/${VAC}/return`)[0]?.body).toEqual({ note: "Add the salary band." }));
  });
});

describe("A candidate from BCMS", () => {
  it("shows the candidate's notes and hides what BCMS does not have", async () => {
    bcmsWith({
      [`GET /applications/${APP}`]: {
        application: application({ cvFileName: "Kemi_CV.pdf", notes: [{ id: "n1", text: "Strong references.", author: { id: ME, name: "Priya Shah" }, createdAt: "2026-12-11T09:00:00Z" }] }),
      },
    });
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    await userEvent.click(await screen.findByRole("tab", { name: "History" }));
    expect(await screen.findByText("Strong references.")).toBeTruthy();
    for (const name of [/Human Review/, /View CV/, /Interview Invitation/]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.getByRole("button", { name: /Download CV/ }).hasAttribute("disabled")).toBe(false);
  });

  it("adds an HR note in BCMS", async () => {
    const bcms = bcmsWith({
      [`POST /applications/${APP}/notes`]: (call: Call) => ({
        application: application({ notes: [{ id: "n2", text: (call.body as { text: string }).text, author: { id: ME, name: "Priya Shah" }, createdAt: "2026-12-20T09:00:00Z" }] }),
      }),
    });
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    await userEvent.click(await screen.findByRole("button", { name: /Add HR Note/ }));
    await userEvent.type(within(screen.getByRole("dialog")).getByRole("textbox"), "Call back on Monday.");
    await userEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(bcms.sent("POST", `/applications/${APP}/notes`)[0]?.body).toEqual({ text: "Call back on Monday." }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("sends the vacancy's assessment invitation through BCMS", async () => {
    const bcms = bcmsWith({
      [`POST /applications/${APP}/assessment-invite`]: { application: application({ status: "assessment" }), link: "https://x", expiresAt: "2026-12-27T00:00:00Z" },
    });
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    await userEvent.click(await screen.findByRole("button", { name: /Send Assessment Invitation/ }));
    await waitFor(() => expect(bcms.sent("POST", `/applications/${APP}/assessment-invite`)[0]?.body).toEqual({}));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Send Assessment Invitation/ })).toBeNull());
  });
});

describe("CV analysis and human review in BCMS", () => {
  it("reads the CV from BCMS, analyses it against the job role and saves the result", async () => {
    vi.mocked(extractCvText).mockResolvedValueOnce(CV_TEXT);
    const bcms = bcmsWith(
      {
        [`GET /applications/${APP}`]: { application: application({ cvFileName: "Kemi_CV.pdf" }) },
        ...roleAndCv(`/applications/${APP}/cv`),
        [`PUT /applications/${APP}/cv-analysis`]: (call: Call) => {
          const body = call.body as { result: BcmsCvAnalysis["result"]; roleTitle: string };
          return {
            application: application({
              cvFileName: "Kemi_CV.pdf",
              cvAnalysis: { ...body, analysedAt: "2026-12-20T09:00:00Z", analysedBy: { id: ME, name: "Priya Shah" } },
            }),
          };
        },
      },
      vacancy({ jobRole: { id: ROLE, title: "Field Sales Lead" } }),
    );
    renderWithAi(<CandidateProfileView candidateId={APP} />, mockClient("user-priya"));
    const run = await screen.findByRole("button", { name: "Run CV Analysis" });
    await waitFor(() => expect(run.hasAttribute("disabled")).toBe(false));
    await userEvent.click(run);
    await waitFor(() => expect(bcms.sent("PUT", `/applications/${APP}/cv-analysis`)).toHaveLength(1));
    const sent = bcms.sent("PUT", `/applications/${APP}/cv-analysis`)[0]!.body as { result: BcmsCvAnalysis["result"]; roleTitle: string };
    expect(sent.roleTitle).toBe("Field Sales Lead");
    expect(sent.result.skills.map((x) => x.skill_name)).toEqual(["Negotiation"]);
    expect(vi.mocked(extractCvText).mock.calls[0]![0].name).toBe("Kemi_CV.pdf");
    expect(await screen.findByRole("table", { name: "CV evidence" })).toBeTruthy();
  });

  it("says so when the CV has no text to read, and saves nothing", async () => {
    vi.mocked(extractCvText).mockResolvedValueOnce(null);
    const bcms = bcmsWith(
      { [`GET /applications/${APP}`]: { application: application({ cvFileName: "Kemi_CV.pdf" }) }, ...roleAndCv(`/applications/${APP}/cv`) },
      vacancy({ jobRole: { id: ROLE, title: "Field Sales Lead" } }),
    );
    renderWithAi(<CandidateProfileView candidateId={APP} />, mockClient("user-priya"));
    const run = await screen.findByRole("button", { name: "Run CV Analysis" });
    await waitFor(() => expect(run.hasAttribute("disabled")).toBe(false));
    await userEvent.click(run);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/^No text could be read from this CV/)));
    expect(bcms.sent("PUT", `/applications/${APP}/cv-analysis`)).toHaveLength(0);
  });

  it("cannot run without a job role to compare with", async () => {
    bcmsWith({ [`GET /applications/${APP}`]: { application: application({ cvFileName: "Kemi_CV.pdf" }) } });
    renderWithAi(<CandidateProfileView candidateId={APP} />, mockClient("user-priya"));
    expect((await screen.findByRole("button", { name: "Run CV Analysis" })).hasAttribute("disabled")).toBe(true);
  });

  it("refers a below-pass-mark candidate to the Hiring Manager", async () => {
    const below = application({ status: "assessed", assessmentScore: 40, outcome: "not_progressed", passed: false });
    const bcms = bcmsWith({
      "GET /applications": { applications: [below], pagination: page },
      [`GET /applications/${APP}`]: { application: below },
      [`POST /applications/${APP}/refer`]: {
        application: { ...below, outcome: "human_review", referral: { reason: "Had a power cut.", by: { id: ME, name: "Priya Shah" }, at: "2026-12-20T09:00:00Z" } },
      },
    });
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    expect(await screen.findByText("Outcome to confirm: Not Progressed")).toBeTruthy();
    expect(screen.getByText("Scored 40%, below the pass mark.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirm Not Progressed" })).toBeNull();
    await userEvent.type(screen.getByLabelText("Why you are referring"), "Had a power cut.");
    await userEvent.click(screen.getByRole("button", { name: "Refer to Hiring Manager" }));
    await waitFor(() => expect(bcms.sent("POST", `/applications/${APP}/refer`)[0]?.body).toEqual({ reason: "Had a power cut." }));
    expect(await screen.findByText(/Referred to the Hiring Manager by Priya Shah/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Refer to Hiring Manager" })).toBeNull();
  });
});

describe("Flagging a CV that could not be read, in BCMS", () => {
  it("records the problem without asking for corrected text, shows it, and clears it", async () => {
    const issue = { note: "Scanned image, no text", by: { id: ME, name: "Priya Shah" }, at: "2026-12-20T09:00:00Z" };
    const bcms = bcmsWith({
      [`GET /applications/${APP}`]: { application: application() },
      [`PUT /applications/${APP}/cv-issue`]: (call: Call) => ({ application: application({ cvIssue: { ...issue, note: (call.body as { note: string }).note } }) }),
      [`DELETE /applications/${APP}/cv-issue`]: { application: application({ cvIssue: null }) },
    });
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    await userEvent.click(await screen.findByRole("button", { name: /Flag Extraction Issue/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByLabelText(/Corrected CV text/)).toBeNull();
    await userEvent.type(within(dialog).getByLabelText("What is wrong?"), "Scanned image, no text");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bcms.sent("PUT", `/applications/${APP}/cv-issue`)[0]?.body).toEqual({ note: "Scanned image, no text" }));
    expect(await screen.findByText("CV extraction issue")).toBeTruthy();
    await userEvent.click(screen.getByRole("tab", { name: "History" }));
    expect(await screen.findByText(/Scanned image, no text \(Priya Shah,/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(bcms.sent("DELETE", `/applications/${APP}/cv-issue`)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText("CV extraction issue")).toBeNull());
  });
});

describe("Assessment results and written marking from BCMS", () => {
  const ATTEMPT = "9a0b1c2d-3e4f-4a51-8b6c-7d8e9f0a1b2c";
  const WQ = "0b1c2d3e-4f50-4a61-9c7d-8e9f0a1b2c3d";
  const attempt = (o: Partial<BcmsCandidateAssessment> = {}): BcmsCandidateAssessment => ({
    id: ATTEMPT,
    assessment: { id: ASSESSMENT, name: "Sales aptitude" },
    state: "submitted",
    invitedAt: "2026-12-11T09:00:00Z",
    expiresAt: "2026-12-18T09:00:00Z",
    startedAt: "2026-12-12T09:00:00Z",
    submittedAt: "2026-12-12T09:25:00Z",
    score: null,
    correct: 3,
    total: 4,
    version: 2,
    passed: null,
    late: false,
    awaitingMarking: 1,
    written: [
      {
        questionId: WQ,
        title: "Handling a complaint",
        text: "A customer complains about a late delivery. What do you do?",
        rubric: "1: Apologises\n3: Apologises and fixes it",
        answer: "I apologise, check the order and arrange a new delivery date.",
        maxScore: 5,
        mark: null,
      },
    ],
    ...o,
  });

  it("shows the attempt, its score waiting for marking, and the written answer with its rubric", async () => {
    bcmsWith({ [`GET /applications/${APP}`]: { application: application({ status: "assessment", assessments: [attempt()] }) } });
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Assessment" }));
    expect(await screen.findByText("Sales aptitude v2")).toBeTruthy();
    const result = screen.getByRole("region", { name: "Assessment result" });
    expect(within(result).getByText("Pending")).toBeTruthy();
    expect(within(result).getByText("Awaiting written scoring")).toBeTruthy();
    const written = screen.getByRole("region", { name: "Written answers" });
    expect(within(written).getByText(/arrange a new delivery date/)).toBeTruthy();
    expect(within(written).getByText(/Apologises and fixes it/)).toBeTruthy();
    // BCMS marks out of 5, whatever the rubric's levels.
    expect(within(written).getAllByRole("radio")).toHaveLength(6);
  });

  it("marks a written answer in BCMS, which then works out the score", async () => {
    const bcms = bcmsWith({
      [`GET /applications/${APP}`]: { application: application({ status: "assessment", assessments: [attempt()] }) },
      [`PUT /applications/${APP}/assessments/${ATTEMPT}/written/${WQ}`]: (call: Call) => {
        const { score, comment } = call.body as { score: number; comment: string };
        const marked = attempt({
          score: 95,
          passed: true,
          awaitingMarking: 0,
          written: [
            {
              ...attempt().written[0]!,
              mark: { score, maxScore: 5, comment, scoredById: ME, scoredByName: "Priya Shah", scoredAt: "2026-12-20T09:00:00Z" },
            },
          ],
        });
        return { application: application({ status: "assessment", assessmentScore: 95, assessments: [marked] }) };
      },
    });
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Assessment" }));
    const written = await screen.findByRole("region", { name: "Written answers" });
    await userEvent.click(within(written).getByLabelText("Score 4"));
    await userEvent.type(within(written).getByLabelText("Evidence for this score (optional)"), "Clear plan, no follow-up.");
    await userEvent.click(within(written).getByRole("button", { name: "Save score" }));
    await waitFor(() =>
      expect(bcms.sent("PUT", `/applications/${APP}/assessments/${ATTEMPT}/written/${WQ}`)[0]?.body).toEqual({ score: 4, comment: "Clear plan, no follow-up." }),
    );
    const result = screen.getByRole("region", { name: "Assessment result" });
    expect(await within(result).findByText("95%")).toBeTruthy();
    expect(within(result).getByText("Met the pass mark")).toBeTruthy();
    expect(screen.getByText(/Scored 4\/5 by Priya Shah/)).toBeTruthy();
  });

  it("says when the candidate has not been invited, and before they submit", async () => {
    bcmsWith({ [`GET /applications/${APP}`]: { application: application({ assessments: [] }) } });
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Assessment" }));
    expect(await screen.findByText(/Not invited yet/)).toBeTruthy();
  });

  it("sends a new assessment link from BCMS", async () => {
    const open = attempt({ state: "invited", startedAt: null, submittedAt: null, written: [] });
    const bcms = bcmsWith({
      [`GET /applications/${APP}`]: { application: application({ status: "assessment", assessments: [open] }) },
      [`POST /applications/${APP}/assessments/${ATTEMPT}/resend`]: { application: application({ status: "assessment", assessments: [open] }) },
    });
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    await userEvent.click(await screen.findByRole("button", { name: /Resend Invitation/ }));
    await waitFor(() => expect(bcms.sent("POST", `/applications/${APP}/assessments/${ATTEMPT}/resend`)).toHaveLength(1));
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("The old link no longer works"));
  });

  it("gives a candidate extra time in BCMS", async () => {
    const running = attempt({ state: "in_progress", submittedAt: null, written: [] });
    const bcms = bcmsWith({
      [`GET /applications/${APP}`]: { application: application({ status: "assessment", assessments: [running] }) },
      [`POST /applications/${APP}/assessments/${ATTEMPT}/extra-time`]: (call: Call) => {
        const { minutes, reason } = call.body as { minutes: number; reason: string };
        const given = attempt({ ...running, extraTime: [{ minutes, reason, by: { id: ME, name: "Priya Shah" }, at: "2026-12-12T09:10:00Z" }] });
        return { application: application({ status: "assessment", assessments: [given] }) };
      },
    });
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Assessment" }));
    const section = await screen.findByRole("region", { name: "Extra time" });
    await userEvent.type(within(section).getByLabelText("Extra minutes"), "15");
    await userEvent.type(within(section).getByLabelText("Reason for extra time"), "Power cut");
    await userEvent.click(within(section).getByRole("button", { name: "Add time" }));
    await waitFor(() => expect(bcms.sent("POST", `/applications/${APP}/assessments/${ATTEMPT}/extra-time`)[0]?.body).toEqual({ minutes: 15, reason: "Power cut" }));
    expect(await within(section).findByText(/15 minutes by Priya Shah/)).toBeTruthy();
  });

  it("shows the camera log and lets HR allow the candidate to continue without a camera", async () => {
    const camera = { policy: "required" as const, agreedAt: null, waived: null, on: false, events: [] };
    const running = attempt({ state: "in_progress", submittedAt: null, written: [], camera });
    const bcms = bcmsWith({
      [`GET /applications/${APP}`]: { application: application({ status: "assessment", assessments: [running] }) },
      [`POST /applications/${APP}/assessments/${ATTEMPT}/camera-waiver`]: (call: Call) => {
        const waived = { by: { id: ME, name: "Priya Shah" }, at: "2026-12-12T09:05:00Z", reason: (call.body as { reason: string }).reason };
        return { application: application({ status: "assessment", assessments: [attempt({ ...running, camera: { ...camera, waived } })] }) };
      },
    });
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Assessment" }));
    const log = await screen.findByRole("region", { name: "Camera log" });
    await userEvent.type(within(log).getByLabelText("Reason for allowing without camera"), "No webcam");
    await userEvent.click(within(log).getByRole("button", { name: "Allow without camera" }));
    await waitFor(() => expect(bcms.sent("POST", `/applications/${APP}/assessments/${ATTEMPT}/camera-waiver`)[0]?.body).toEqual({ reason: "No webcam" }));
    expect(await within(screen.getByRole("region", { name: "Camera log" })).findByText(/Allowed without camera by Priya Shah/)).toBeTruthy();
  });

  it("lists the attempt's events from BCMS, with who acted", async () => {
    const events = [
      { type: "opened", at: "2026-12-12T08:59:00Z", note: null, by: null },
      { type: "extra_time", at: "2026-12-12T09:10:00Z", note: "15 minutes", by: { id: ME, name: "Priya Shah" } },
    ];
    bcmsWith({ [`GET /applications/${APP}`]: { application: application({ status: "assessment", assessments: [attempt({ events })] }) } });
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Assessment" }));
    const list = await screen.findByRole("region", { name: "Attempt events" });
    expect(within(list).getByText("Link opened")).toBeTruthy();
    expect(within(list).getByText(/by Priya Shah: 15 minutes/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Camera log" })).toBeNull();
  });

  it("keeps the attempts when the candidate list reloads", () => {
    const detail = applicationFromBcms(application({ assessments: [attempt({ state: "in_progress", submittedAt: null, written: [] })] }), ORG);
    putLiveRecord("applications", detail);
    putLiveRecord("applications", applicationFromBcms(application(), ORG));
    expect(recruitmentStore.data().applications.find((a) => a.id === APP)?.liveAssessments?.[0]?.state).toBe("in_progress");
  });
});

describe("Written interviews in BCMS", () => {
  const SET = "7a8b9c0d-1e2f-4a30-8b4c-5d6e7f8091a2";
  const INTERVIEW = "1c2d3e4f-5061-4a72-8d8e-9f0a1b2c3d4e";
  // No assessment, so the candidate can go straight to the interview.
  const withInterview = vacancy({
    assessment: null,
    interview: { enabled: true, passMark: 70, questionSet: { id: SET, name: "Sales interview", status: "approved", version: 1 } },
  });
  const questionSet = {
    assessment: {
      questions: [
        { title: "Pricing", text: "Which price is right?", responseType: "MULTIPLE_CHOICE" },
        { title: "Your team", text: "Tell us about a team you led and what you changed.", responseType: "WRITTEN" },
        { title: "A lost deal", text: "Describe a deal you lost and what you learnt.", responseType: "WRITTEN" },
      ],
    },
  };
  const interview = (o: Partial<BcmsInterview> = {}): BcmsInterview => ({
    id: INTERVIEW,
    state: "invited",
    invitedAt: "2026-12-20T09:00:00Z",
    expiresAt: "2026-12-27T09:00:00Z",
    submittedAt: null,
    questions: [
      { id: "q1", text: "Tell us about a team you led and what you changed.", answer: null },
      { id: "q2", text: "Describe a deal you lost and what you learnt.", answer: null },
    ],
    ...o,
  });

  it("sends the question set's written questions to the candidate and shows the interview", async () => {
    const bcms = bcmsWith(
      {
        [`GET /applications/${APP}`]: { application: application({ interviews: [] }) },
        [`GET /org-assessments/${SET}`]: questionSet,
        [`POST /applications/${APP}/interview-invite`]: {
          application: application({ status: "interview", interviews: [interview()] }),
          link: "https://x",
          expiresAt: "2026-12-27T09:00:00Z",
        },
      },
      withInterview,
    );
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    await userEvent.click(await screen.findByRole("button", { name: /Send Interview Invitation/ }));
    await waitFor(() =>
      expect(bcms.sent("POST", `/applications/${APP}/interview-invite`)[0]?.body).toEqual({
        questions: ["Tell us about a team you led and what you changed.", "Describe a deal you lost and what you learnt."],
      }),
    );
    expect(toast.success).toHaveBeenCalledWith("Interview invitation sent to kemi@example.com.");
    const shown = await screen.findByRole("region", { name: "Written interview" });
    expect(within(shown).getByText("Invited")).toBeTruthy();
    expect(within(shown).getByText(/Describe a deal you lost/)).toBeTruthy();
    expect(within(shown).getByText(/once the candidate submits/)).toBeTruthy();
    // Not submitted yet, so HR can send a new link.
    expect(screen.getByRole("button", { name: /Resend Interview Invitation/ })).toBeTruthy();
  });

  it("shows the candidate's answers once they submit, with nothing more to send", async () => {
    const submitted = interview({
      state: "submitted",
      submittedAt: "2026-12-22T09:00:00Z",
      questions: [
        { id: "q1", text: "Tell us about a team you led and what you changed.", answer: "I led six reps and moved us to weekly pipeline reviews." },
        { id: "q2", text: "Describe a deal you lost and what you learnt.", answer: null },
      ],
    });
    bcmsWith({ [`GET /applications/${APP}`]: { application: application({ status: "interview", interviews: [submitted] }) } }, withInterview);
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Interview" }));
    const shown = await screen.findByRole("region", { name: "Written interview" });
    expect(within(shown).getByText("Submitted")).toBeTruthy();
    expect(within(shown).getByText(/weekly pipeline reviews/)).toBeTruthy();
    expect(within(shown).getByText("No answer given (scores 0).")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Interview Invitation/ })).toBeNull();
  });

  it("marks an interview answer in BCMS, which scores the interview once every answer is marked", async () => {
    const answered = [
      { id: "q1", text: "Tell us about a team you led and what you changed.", answer: "I led six reps and moved us to weekly pipeline reviews.", maxScore: 5, mark: null },
      { id: "q2", text: "Describe a deal you lost and what you learnt.", answer: null, maxScore: 5, mark: null },
    ];
    const submitted = interview({ state: "submitted", submittedAt: "2026-12-22T09:00:00Z", questions: answered, score: null, passed: null, awaitingMarking: 1 });
    const bcms = bcmsWith(
      {
        [`GET /applications/${APP}`]: { application: application({ status: "interview", interviews: [submitted] }) },
        [`PUT /applications/${APP}/interviews/${INTERVIEW}/answers/q1`]: (call: Call) => {
          const { score, comment } = call.body as { score: number; comment: string };
          const mark = { score, maxScore: 5, comment, scoredById: ME, scoredByName: "Priya Shah", scoredAt: "2026-12-23T09:00:00Z" };
          const marked = interview({ ...submitted, questions: [{ ...answered[0]!, mark }, answered[1]!], score: 40, passed: false, awaitingMarking: 0 });
          return { application: application({ status: "interview", interviews: [marked] }) };
        },
      },
      withInterview,
    );
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Interview" }));
    const shown = await screen.findByRole("region", { name: "Written interview" });
    const summary = within(shown).getByRole("group", { name: "Interview score" });
    expect(within(summary).getByText("Pending")).toBeTruthy();
    expect(within(summary).getByText("Awaiting marking")).toBeTruthy();
    // The unanswered question scores 0 and has nothing to mark.
    expect(within(shown).getAllByRole("button", { name: "Save score" })).toHaveLength(1);
    await userEvent.click(within(shown).getByLabelText("Score 4"));
    await userEvent.type(within(shown).getByLabelText("Evidence for this score (optional)"), "Clear example.");
    await userEvent.click(within(shown).getByRole("button", { name: "Save score" }));
    await waitFor(() =>
      expect(bcms.sent("PUT", `/applications/${APP}/interviews/${INTERVIEW}/answers/q1`)[0]?.body).toEqual({ score: 4, comment: "Clear example." }),
    );
    expect(await within(summary).findByText("40%")).toBeTruthy();
    expect(within(summary).getByText("Below the interview pass mark")).toBeTruthy();
    expect(within(shown).getByText(/Scored 4\/5 by Priya Shah/)).toBeTruthy();
  });

  it("shows the interview's events and camera log, and lets HR allow it without a camera", async () => {
    const camera = { policy: "required" as const, agreedAt: null, waived: null, on: false, events: [] };
    const events = [
      { type: "invited", at: "2026-12-20T09:00:00Z", note: null, by: null },
      { type: "opened", at: "2026-12-20T10:00:00Z", note: null, by: null },
      { type: "technical_issue", at: "2026-12-20T10:05:00Z", note: "My microphone stopped", by: null },
    ];
    const open = interview({ events, camera });
    const bcms = bcmsWith(
      {
        [`GET /applications/${APP}`]: { application: application({ status: "interview", interviews: [open] }) },
        [`POST /applications/${APP}/interviews/${INTERVIEW}/camera-waiver`]: (call: Call) => {
          const waived = { by: { id: ME, name: "Priya Shah" }, at: "2026-12-20T11:00:00Z", reason: (call.body as { reason: string }).reason };
          return { application: application({ status: "interview", interviews: [interview({ events, camera: { ...camera, waived } })] }) };
        },
      },
      vacancy({ camera: "required", assessment: null, interview: withInterview.interview }),
    );
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Interview" }));
    const list = await screen.findByRole("region", { name: "Interview events" });
    expect(within(list).getByText("Link opened")).toBeTruthy();
    expect(within(list).getByText("Technical problem reported")).toBeTruthy();
    expect(within(list).getByText(/My microphone stopped/)).toBeTruthy();
    const log = screen.getByRole("region", { name: "Camera log" });
    await userEvent.type(within(log).getByLabelText("Reason for allowing without camera"), "No webcam at home");
    await userEvent.click(within(log).getByRole("button", { name: "Allow without camera" }));
    await waitFor(() =>
      expect(bcms.sent("POST", `/applications/${APP}/interviews/${INTERVIEW}/camera-waiver`)[0]?.body).toEqual({ reason: "No webcam at home" }),
    );
    expect(await within(screen.getByRole("region", { name: "Camera log" })).findByText(/Allowed without camera by Priya Shah/)).toBeTruthy();
  });

  it("shows no camera log when the vacancy has no camera", async () => {
    const off = interview({ camera: { policy: "off", agreedAt: null, waived: null, on: false, events: [] } });
    bcmsWith({ [`GET /applications/${APP}`]: { application: application({ status: "interview", interviews: [off] }) } }, withInterview);
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Interview" }));
    expect(await screen.findByRole("region", { name: "Written interview" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Camera log" })).toBeNull();
  });

  it("says why when the question set has too many questions, and sends nothing", async () => {
    const many = { assessment: { questions: Array.from({ length: 11 }, (_, i) => ({ title: "", text: `Interview question number ${i + 1}?`, responseType: "WRITTEN" })) } };
    const bcms = bcmsWith(
      { [`GET /applications/${APP}`]: { application: application({ interviews: [] }) }, [`GET /org-assessments/${SET}`]: many },
      withInterview,
    );
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    await userEvent.click(await screen.findByRole("button", { name: /Send Interview Invitation/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("A written interview can have at most 10 questions; this question set has 11."));
    expect(bcms.sent("POST", `/applications/${APP}/interview-invite`)).toHaveLength(0);
  });

  it("waits for the assessment's pass mark when the vacancy has one", async () => {
    bcmsWith(
      { [`GET /applications/${APP}`]: { application: application({ interviews: [], assessments: [] }) } },
      vacancy({ interview: withInterview.interview }),
    );
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    expect(await screen.findByRole("button", { name: /Send Assessment Invitation/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Interview Invitation/ })).toBeNull();
  });

  it("keeps the interviews when the candidate list reloads", () => {
    putLiveRecord("applications", applicationFromBcms(application({ interviews: [interview()] }), ORG));
    putLiveRecord("applications", applicationFromBcms(application(), ORG));
    expect(recruitmentStore.data().applications.find((a) => a.id === APP)?.liveInterviews?.[0]?.id).toBe(INTERVIEW);
  });
});

describe("Moving a candidate between stages", () => {
  it("moves the candidate to the chosen stage in BCMS", async () => {
    const bcms = bcmsWith({
      [`GET /applications/${APP}`]: { application: application() },
      [`POST /applications/${APP}/stage`]: (call: Call) => ({ application: application({ status: (call.body as { status: "screening" }).status }) }),
    });
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    const picker = await screen.findByRole("combobox", { name: "Move to stage" });
    expect([...picker.querySelectorAll("option")].map((o) => o.textContent)).toEqual([
      "Stage: New",
      "Stage: Screening",
      "Stage: Assessment",
      "Stage: Interview",
      "Stage: Offer",
    ]);
    await userEvent.selectOptions(picker, "screening");
    await waitFor(() => expect(bcms.sent("POST", `/applications/${APP}/stage`)[0]?.body).toEqual({ status: "screening" }));
    await waitFor(() => expect((screen.getByRole("combobox", { name: "Move to stage" }) as HTMLSelectElement).value).toBe("screening"));
  });

  it("does not offer stages once the candidate is hired or rejected", async () => {
    fakeBcms({
      "GET /vacancies": { vacancies: [vacancy()], pagination: page },
      "GET /applications": { applications: [application({ status: "hired" })], pagination: page },
      "GET /cv-bank": { entries: [], pagination: page },
      "GET /users": { users: [] },
      [`GET /applications/${APP}`]: { application: application({ status: "hired" }) },
    });
    renderWithAi(<CandidateProfileView candidateId={APP} />);
    await screen.findByRole("button", { name: /Add HR Note/ });
    expect(screen.queryByRole("combobox", { name: "Move to stage" })).toBeNull();
  });
});

describe("Hiring Manager decisions in BCMS", () => {
  const hold = (o: Partial<BcmsHiringDecision> = {}): BcmsHiringDecision => ({
    id: "hd1",
    decision: "hold",
    note: "Waiting on references.",
    override: null,
    by: { id: HM, name: "Hana Malik" },
    at: "2026-12-21T09:00:00Z",
    ...o,
  });
  /** BCMS with the Hiring Manager signed in and one candidate, as the list and as their own record. */
  function asHiringManager(candidate: Partial<BcmsApplication>, extra: Record<string, unknown> = {}) {
    signIn("line_manager", ["recruitment.view"]);
    return fakeBcms({
      "GET /vacancies": { vacancies: [vacancy({ status: "published" })], pagination: page },
      "GET /applications": { applications: [application(candidate)], pagination: page },
      "GET /cv-bank": { entries: [], pagination: page },
      "GET /users": { users: [] },
      ...extra,
    });
  }

  it("shows BCMS's outcome and the latest decision on the shortlist", async () => {
    asHiringManager({ status: "assessment", assessmentScore: 80, outcome: "qualified", hiringDecision: hold() });
    render(<ShortlistView vacancyId={VAC} />);
    const row = (await screen.findByText("Kemi Lawal")).closest("tr")!;
    expect(row.textContent).toContain("Qualified");
    expect(row.textContent).toContain("On hold");
  });

  it("records a selection in BCMS and shows every decision", async () => {
    const candidate = { status: "assessment", assessmentScore: 80, outcome: "qualified" as const };
    const bcms = asHiringManager(candidate, {
      [`GET /applications/${APP}`]: { application: application({ ...candidate, hiringDecisions: [hold()] }) },
      [`POST /applications/${APP}/hiring-decision`]: {
        application: application({ ...candidate, hiringDecisions: [hold(), hold({ id: "hd2", decision: "selected", note: "", at: "2026-12-22T09:00:00Z" })] }),
      },
    });
    render(<CandidateReportView applicationId={APP} />);
    const history = await screen.findByRole("list", { name: "Decision history" });
    expect(history.textContent).toContain("Waiting on references.");
    await userEvent.click(screen.getByRole("button", { name: /Select for Physical Interview/ }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Select" }));
    await waitFor(() => expect(bcms.sent("POST", `/applications/${APP}/hiring-decision`)[0]?.body).toEqual({ decision: "selected", note: "" }));
    await waitFor(() => expect(screen.getByRole("list", { name: "Decision history" }).textContent).toContain("Selected for physical interview"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("overrides a not-progressed outcome in BCMS with the reason", async () => {
    const reason = "Strong field results outweigh the written test.";
    const bcms = asHiringManager(
      { status: "assessment", assessmentScore: 40, outcome: "not_progressed" },
      {
        [`GET /applications/${APP}`]: { application: application({ status: "assessment", assessmentScore: 40, outcome: "not_progressed", hiringDecisions: [] }) },
        [`POST /applications/${APP}/hiring-override`]: {
          application: application({
            status: "assessment",
            assessmentScore: 40,
            outcome: "qualified",
            hiringDecisions: [hold({ decision: "override", note: reason, override: { from: "not_progressed", to: "qualified" } })],
          }),
        },
      },
    );
    render(<CandidateReportView applicationId={APP} />);
    expect((await screen.findByRole("button", { name: /Select for Physical Interview/ })).hasAttribute("disabled")).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: /Override Outcome/ }));
    await userEvent.type(within(screen.getByRole("dialog")).getByRole("textbox"), reason);
    await userEvent.click(screen.getByRole("button", { name: "Record override" }));
    await waitFor(() => expect(bcms.sent("POST", `/applications/${APP}/hiring-override`)[0]?.body).toEqual({ to: "qualified", reason }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Select for Physical Interview/ }).hasAttribute("disabled")).toBe(false));
  });

  it("offers no decisions once the application is closed", async () => {
    asHiringManager({ status: "hired", outcome: "qualified" }, { [`GET /applications/${APP}`]: { application: application({ status: "hired", outcome: "qualified" }) } });
    render(<CandidateReportView applicationId={APP} />);
    expect(await screen.findByText(/This application is closed/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Hold/ })).toBeNull();
  });
});

describe("The CV bank from BCMS", () => {
  it("checks a CV's fit against a vacancy's job role and saves it in BCMS", async () => {
    vi.mocked(extractCvText).mockResolvedValueOnce(CV_TEXT);
    const bcms = bcmsWith(
      {
        ...roleAndCv(`/cv-bank/${CV}/cv`),
        [`PUT /cv-bank/${CV}/fit-checks/${VAC}`]: (call: Call) => {
          const body = call.body as { result: BcmsCvAnalysis["result"]; roleTitle: string };
          return {
            entry: entry({
              fitChecks: [
                { ...body, analysedAt: "2026-12-20T09:00:00Z", analysedBy: { id: ME, name: "Priya Shah" }, vacancy: { id: VAC, title: "Field Sales Lead" } },
              ],
            }),
          };
        },
      },
      vacancy({ status: "published", jobRole: { id: ROLE, title: "Field Sales Lead" } }),
    );
    renderWithAi(<CvBankView />, mockClient("user-priya"));
    await userEvent.selectOptions(await screen.findByLabelText("Compare with vacancy"), VAC);
    const row = screen.getByText("Tunde Bello").closest("tr")!;
    await userEvent.click(await within(row).findByRole("button", { name: "Check fit" }));
    await waitFor(() => expect(bcms.sent("PUT", `/cv-bank/${CV}/fit-checks/${VAC}`)).toHaveLength(1));
    expect((bcms.sent("PUT", `/cv-bank/${CV}/fit-checks/${VAC}`)[0]!.body as { roleTitle: string }).roleTitle).toBe("Field Sales Lead");
    await waitFor(() => expect(within(screen.getByText("Tunde Bello").closest("tr")!).queryByRole("button", { name: "Check fit" })).toBeNull());
  });

  it("shows the emails BCMS sent the person", async () => {
    bcmsWith({
      [`GET /cv-bank/${CV}/emails`]: {
        emails: [
          { id: "e1", to: "tunde@example.com", subject: "Your CV is in our talent pool", kind: "cv_bank_added", status: "sent", sentAt: "2026-12-01T09:00:00Z", applicationId: null },
          { id: "e2", to: "tunde@example.com", subject: "A role you may like", kind: "cv_bank_invite", status: "failed", sentAt: "2026-12-05T09:00:00Z", applicationId: null },
        ],
      },
    });
    renderWithAi(<CvBankView />);
    await userEvent.click(await screen.findByRole("button", { name: "View Tunde Bello" }));
    expect(await screen.findByText("Your CV is in our talent pool")).toBeTruthy();
    expect(screen.getByText("A role you may like (not delivered)")).toBeTruthy();
  });

  it("adds a CV with the file and the person's consent", async () => {
    const bcms = bcmsWith({ "POST /cv-bank": { entry: entry({ id: "7f8192a3-b4c5-4cd6-8b5c-6d7e8f9a0b12", fullName: "Kemi Lawal", email: "kemi@example.com" }) } });
    renderWithAi(<CvBankView />);
    await screen.findByText("Tunde Bello");
    await userEvent.click(screen.getByRole("button", { name: /Add CV/ }));
    const dialog = screen.getByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("Full name", { exact: false }), "Kemi Lawal");
    await userEvent.type(within(dialog).getByLabelText("Email", { exact: false }), "kemi@example.com");
    const file = new File(["%PDF-1.4 cv"], "Kemi_CV.pdf", { type: "application/pdf" });
    await userEvent.upload(within(dialog).getByLabelText("CV file"), file);
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "The person agreed to this" }));
    await userEvent.type(within(dialog).getByPlaceholderText(/agreed by email/), "Agreed by phone on 3 March.");
    await userEvent.click(within(dialog).getByRole("button", { name: /Add to CV bank/ }));
    await waitFor(() => expect(bcms.sent("POST", "/cv-bank")).toHaveLength(1));
    const form = bcms.sent("POST", "/cv-bank")[0]!.body as FormData;
    expect(form.get("fullName")).toBe("Kemi Lawal");
    expect(form.get("consentConfirmed")).toBe("true");
    expect(form.get("notes")).toBe("Agreed: Agreed by phone on 3 March.");
    expect((form.get("cv") as File).name).toBe("Kemi_CV.pdf");
    expect(await screen.findByText("Kemi Lawal")).toBeTruthy();
  });

  it("edits a CV's details, sending only what changed", async () => {
    const bcms = bcmsWith({
      [`PATCH /cv-bank/${CV}`]: (call: Call) => ({ entry: entry(call.body as Partial<BcmsCvEntry>) }),
    });
    renderWithAi(<CvBankView />);
    await userEvent.click(await screen.findByRole("button", { name: "View Tunde Bello" }));
    await userEvent.click(screen.getByRole("button", { name: /Edit Details/ }));
    const section = screen.getByRole("region", { name: "Edit details" });
    await userEvent.type(within(section).getByLabelText("Phone"), "+234 800 000 0000");
    await userEvent.type(within(section).getByLabelText(/Skills/), ", Pricing");
    await userEvent.click(within(section).getByRole("button", { name: "Save Details" }));
    await waitFor(() =>
      expect(bcms.sent("PATCH", `/cv-bank/${CV}`)[0]?.body).toEqual({ phone: "+234 800 000 0000", skills: ["Negotiation", "Pricing"] }),
    );
    await waitFor(() => expect(screen.queryByRole("region", { name: "Edit details" })).toBeNull());
  });

  it("removes a CV from BCMS", async () => {
    const bcms = bcmsWith({ [`DELETE /cv-bank/${CV}`]: () => new Response(null, { status: 204 }) });
    renderWithAi(<CvBankView />);
    await userEvent.click(await screen.findByRole("button", { name: "View Tunde Bello" }));
    await userEvent.click(screen.getByRole("button", { name: /Remove from CV bank/ }));
    await userEvent.click(screen.getByRole("button", { name: "Delete CV" }));
    await waitFor(() => expect(bcms.sent("DELETE", `/cv-bank/${CV}`)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText("Tunde Bello")).toBeNull());
  });
});
