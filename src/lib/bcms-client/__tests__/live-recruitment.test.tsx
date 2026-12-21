import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithAi } from "@/features/ai/testing";
import { CandidateProfileView } from "@/features/recruitment/components/candidate-profile-view";
import { CvBankView } from "@/features/recruitment/components/cv-bank-view";
import { VacancyApprovalView } from "@/features/recruitment/components/hiring-manager-views";
import { VacancyListView } from "@/features/recruitment/components/vacancy-list-view";
import { VacancyView } from "@/features/recruitment/components/vacancy-view";
import type { BcmsApplication, BcmsCvEntry, BcmsVacancy } from "@/features/recruitment/services/live-recruitment";
import { leaveLiveRecords } from "@/features/recruitment/services/vacancies";
import { useSessionStore } from "@/stores/session-store";

import { fakeBcms, refuse, type Call } from "./fake-bcms";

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
    for (const name of [/CV Analysis/, /Human Review/, /Flag Extraction Issue/, /View CV/, /Interview Invitation/]) {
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

describe("The CV bank from BCMS", () => {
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
