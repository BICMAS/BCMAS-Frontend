import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  LiveCandidateAssessmentView,
  LiveCandidateInterviewView,
  LiveCareersApplicationView,
  LiveWithdrawCvView,
} from "@/features/recruitment/components/live-candidate-pages";
import type { BcmsCandidateAssessment, BcmsCandidateInterview } from "@/features/recruitment/services/live-public";

import { fakeBcms, refuse, type Call } from "./fake-bcms";

vi.mock("next/navigation", () => ({ usePathname: () => "/candidate", useRouter: () => ({ push: vi.fn() }) }));

const VAC = "3c4d5e6f-7081-4a92-8d1e-2f3a4b5c6d7e";
const APP = "4d5e6f70-8192-4aa3-9e2f-3a4b5c6d7e8f";
const Q1 = "6f708192-a3b4-4bc5-9a4b-5c6d7e8f9a01";
const Q2 = "7081a2b3-c4d5-4e6f-8a7b-9c0d1e2f3a4b";
const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789-ab";

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Applying from a careers page", () => {
  const vacancy = {
    organisation: { name: "Acme Foods" },
    vacancy: { id: VAC, title: "Field Sales Lead", location: "Lagos", employmentType: "full_time", closingDate: "2999-01-31", department: "Sales", description: "Leads the Lagos team." },
  };

  it("shows the vacancy and sends the application with the CV", async () => {
    const bcms = fakeBcms({
      [`GET /public/careers/acme/vacancies/${VAC}`]: vacancy,
      [`POST /public/careers/acme/vacancies/${VAC}/apply`]: { applicationId: APP, keptOnFile: true },
    });
    render(<LiveCareersApplicationView slug="acme" id={VAC} />);
    expect(await screen.findByRole("heading", { name: "Field Sales Lead" })).toBeTruthy();
    expect(screen.getByText("Leads the Lagos team.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Apply Now" }));
    await userEvent.type(screen.getByLabelText("Full name"), "Kemi Lawal");
    await userEvent.type(screen.getByLabelText(/^Email/), "kemi@example.com");
    await userEvent.type(screen.getByLabelText("Confirm email"), "kemi@example.com");
    await userEvent.upload(screen.getByLabelText("CV file"), new File(["%PDF-1.4 cv"], "Kemi_CV.pdf", { type: "application/pdf" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "I agree to the privacy and consent statement" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Keep my CV for other roles" }));
    await userEvent.click(screen.getByRole("button", { name: "Submit Application" }));
    expect((await screen.findByRole("status")).textContent).toContain(APP.slice(0, 8).toUpperCase());
    const form = bcms.sent("POST", `/public/careers/acme/vacancies/${VAC}/apply`)[0]!.body as FormData;
    expect(form.get("fullName")).toBe("Kemi Lawal");
    expect(form.get("consent")).toBe("true");
    expect(form.get("keepOnFile")).toBe("true");
    expect((form.get("cv") as File).name).toBe("Kemi_CV.pdf");
  });

  it("says when the vacancy is closed", async () => {
    fakeBcms({ [`GET /public/careers/acme/vacancies/${VAC}`]: refuse(404, "NOT_FOUND", "This vacancy is closed or does not exist") });
    render(<LiveCareersApplicationView slug="acme" id={VAC} />);
    expect(await screen.findByText("This vacancy is closed or does not exist")).toBeTruthy();
  });
});

describe("An assessment link from BCMS", () => {
  const base: BcmsCandidateAssessment = {
    organisation: "Acme Foods",
    vacancy: "Field Sales Lead",
    candidate: "Kemi",
    assessment: { name: "Sales aptitude", purpose: "", durationMinutes: 20 },
    state: "not_started",
    expiresAt: "2999-01-01T00:00:00Z",
    startedAt: null,
    endsAt: null,
  };
  const started: BcmsCandidateAssessment = {
    ...base,
    state: "in_progress",
    startedAt: new Date().toISOString(),
    endsAt: new Date(Date.now() + 20 * 60_000).toISOString(),
    questions: [
      { id: Q1, number: 1, title: "Q1", text: "Which customer do you call first?", responseType: "SITUATIONAL_JUDGEMENT", options: [{ id: "a1", text: "The newest" }, { id: "a2", text: "The biggest" }] },
      { id: Q2, number: 2, title: "Q2", text: "A shop is out of stock. What do you do?", responseType: "MULTIPLE_CHOICE", options: [{ id: "b1", text: "Wait" }, { id: "b2", text: "Reorder" }] },
    ],
  };

  it("starts the timer, keeps answers in the browser and submits them to BCMS", async () => {
    const bcms = fakeBcms({
      [`GET /public/assessments/${TOKEN}`]: base,
      [`POST /public/assessments/${TOKEN}/start`]: started,
      [`POST /public/assessments/${TOKEN}/submit`]: { submitted: true },
    });
    render(<LiveCandidateAssessmentView token={TOKEN} />);
    await userEvent.click(await screen.findByRole("button", { name: "Start Assessment" }));
    expect(await screen.findByText("Which customer do you call first?")).toBeTruthy();
    await userEvent.click(screen.getByRole("radio", { name: "The biggest" }));
    expect(window.localStorage.getItem(`bcms-assessment-${TOKEN.slice(0, 24)}`)).toContain("a2");
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    await userEvent.click(screen.getByRole("button", { name: "Submit Assessment" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Submit" }));
    expect(await screen.findByText("Assessment submitted")).toBeTruthy();
    expect(bcms.sent("POST", `/public/assessments/${TOKEN}/submit`)[0]!.body).toEqual({ answers: { [Q1]: "a2" } });
    expect(window.localStorage.getItem(`bcms-assessment-${TOKEN.slice(0, 24)}`)).toBeNull();
  });

  it("sends a written answer as text, and tells BCMS once that the link was opened", async () => {
    const written: BcmsCandidateAssessment = {
      ...started,
      questions: [{ id: Q1, number: 1, title: "Q1", text: "How would you win back a lost shop?", responseType: "WRITTEN", options: [] }],
    };
    const bcms = fakeBcms({
      [`GET /public/assessments/${TOKEN}`]: written,
      [`POST /public/assessments/${TOKEN}/events`]: { recorded: true },
      [`POST /public/assessments/${TOKEN}/submit`]: { submitted: true },
    });
    const { unmount } = render(<LiveCandidateAssessmentView token={TOKEN} />);
    await userEvent.type(await screen.findByRole("textbox", { name: "Your answer" }), "Visit the owner and offer a trial order.");
    expect(await screen.findByText("Saved", {}, { timeout: 3000 })).toBeTruthy();
    await waitFor(() => expect(bcms.sent("POST", `/public/assessments/${TOKEN}/events`)).toHaveLength(1));
    expect(bcms.sent("POST", `/public/assessments/${TOKEN}/events`)[0]!.body).toEqual({ type: "opened" });
    unmount();
    render(<LiveCandidateAssessmentView token={TOKEN} />);
    expect(await screen.findByDisplayValue("Visit the owner and offer a trial order.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Submit Assessment" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Submit" }));
    expect(await screen.findByText("Assessment submitted")).toBeTruthy();
    expect(bcms.sent("POST", `/public/assessments/${TOKEN}/submit`)[0]!.body).toEqual({ answers: { [Q1]: "Visit the owner and offer a trial order." } });
    expect(bcms.sent("POST", `/public/assessments/${TOKEN}/events`)).toHaveLength(1);
  });

  it("sends a support request to BCMS", async () => {
    const bcms = fakeBcms({ [`GET /public/assessments/${TOKEN}`]: started, [`POST /public/assessments/${TOKEN}/events`]: { recorded: true } });
    render(<LiveCandidateAssessmentView token={TOKEN} />);
    await userEvent.click(await screen.findByRole("button", { name: /Request Support/ }));
    await userEvent.type(within(screen.getByRole("dialog")).getByRole("textbox"), "The page froze");
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Send" }));
    expect(await screen.findByText(/The recruitment team has your message/)).toBeTruthy();
    expect(bcms.sent("POST", `/public/assessments/${TOKEN}/events`).map((c) => c.body)).toContainEqual({ type: "support_requested", note: "The page froze" });
  });

  it("adds HR's extra minutes to the time allowed", async () => {
    fakeBcms({ [`GET /public/assessments/${TOKEN}`]: { ...base, extraMinutes: 10 } });
    render(<LiveCandidateAssessmentView token={TOKEN} />);
    expect(await screen.findByText("30 minutes")).toBeTruthy();
  });

  it("asks for the camera when the vacancy needs it, and records the candidate's agreement", async () => {
    const bcms = fakeBcms({ [`GET /public/assessments/${TOKEN}`]: { ...base, camera: "required" }, [`POST /public/assessments/${TOKEN}/camera`]: { recorded: true } });
    render(<LiveCandidateAssessmentView token={TOKEN} />);
    expect(await screen.findByRole("heading", { name: "Camera required" })).toBeTruthy();
    await userEvent.click(screen.getByRole("checkbox", { name: "I agree to use my camera" }));
    await userEvent.click(screen.getByRole("button", { name: "Turn on camera" }));
    await waitFor(() => expect(bcms.sent("POST", `/public/assessments/${TOKEN}/camera`).map((c) => c.body)).toContainEqual({ type: "agreed" }));
    await userEvent.click(screen.getByRole("button", { name: "I can't use a camera" }));
    await userEvent.type(screen.getByRole("textbox", { name: /Tell us what would work for you/ }), "No webcam at home");
    await userEvent.click(screen.getByRole("button", { name: "Ask for another arrangement" }));
    await waitFor(() =>
      expect(bcms.sent("POST", `/public/assessments/${TOKEN}/camera`).map((c) => c.body)).toContainEqual({ type: "alternative_requested", note: "No webcam at home" }),
    );
  });

  it("says when the recruitment team allowed the candidate to continue without a camera", async () => {
    fakeBcms({ [`GET /public/assessments/${TOKEN}`]: { ...base, camera: "required", cameraWaived: true } });
    render(<LiveCandidateAssessmentView token={TOKEN} />);
    expect(await screen.findByText("The recruitment team has confirmed you can continue without a camera.")).toBeTruthy();
  });

  it("says why when the link is not valid", async () => {
    fakeBcms({ [`GET /public/assessments/${TOKEN}`]: refuse(404, "NOT_FOUND", "This link is not valid") });
    render(<LiveCandidateAssessmentView token={TOKEN} />);
    expect(await screen.findByText("This link is not valid")).toBeTruthy();
  });

  it("shows an expired link", async () => {
    fakeBcms({ [`GET /public/assessments/${TOKEN}`]: { ...base, state: "expired" } });
    render(<LiveCandidateAssessmentView token={TOKEN} />);
    expect((await screen.findByText(/This link expired/)).textContent).toContain("the recruitment team at Acme Foods");
  });
});

describe("A written interview link from BCMS", () => {
  const interview: BcmsCandidateInterview = {
    organisation: "Acme Foods",
    vacancy: "Field Sales Lead",
    candidate: "Kemi",
    state: "open",
    expiresAt: "2999-01-01T00:00:00Z",
    questions: [{ id: "q1", text: "Tell us about a time you won back an unhappy customer." }],
  };

  it("asks for consent to share answers with the hiring team, then sends the typed answers", async () => {
    const bcms = fakeBcms({
      [`GET /public/interviews/${TOKEN}`]: interview,
      [`POST /public/interviews/${TOKEN}/submit`]: (call: Call) => ({ submitted: (call.body as { consent: boolean }).consent }),
      [`POST /public/interviews/${TOKEN}/events`]: null,
    });
    render(<LiveCandidateInterviewView token={TOKEN} />);
    expect(await screen.findByText(/agree to my answers being shared with the hiring team/)).toBeTruthy();
    expect(screen.queryByText(/AI suggests scores/)).toBeNull();
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "Continue to equipment check" }));
    await userEvent.click(screen.getByRole("radio", { name: /Type my answers/ }));
    await userEvent.click(screen.getByRole("button", { name: "Start Interview" }));
    await userEvent.type(await screen.findByRole("textbox", { name: "Your answer" }), "I called them the same day and fixed the order.");
    await userEvent.click(screen.getByRole("button", { name: "End Interview" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "End Interview" }));
    expect(await screen.findByText("Interview complete")).toBeTruthy();
    expect(bcms.sent("POST", `/public/interviews/${TOKEN}/submit`)[0]!.body).toEqual({
      consent: true,
      answers: { q1: "I called them the same day and fixed the order." },
    });
  });
});

describe("Reports and the camera on a written interview link", () => {
  const interview: BcmsCandidateInterview = {
    organisation: "Acme Foods",
    vacancy: "Field Sales Lead",
    candidate: "Kemi",
    state: "open",
    expiresAt: "2999-01-01T00:00:00Z",
    questions: [{ id: "q1", text: "Tell us about a time you won back an unhappy customer." }],
  };
  const reports = (bcms: ReturnType<typeof fakeBcms>, what: "events" | "camera") =>
    bcms.sent("POST", `/public/interviews/${TOKEN}/${what}`).map((c) => c.body);

  async function startInterview() {
    await screen.findByText(/agree to my answers being shared/);
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "Continue to equipment check" }));
    await userEvent.click(screen.getByRole("radio", { name: /Type my answers/ }));
    await userEvent.click(screen.getByRole("button", { name: "Start Interview" }));
  }

  it("tells BCMS once that the link was opened", async () => {
    const bcms = fakeBcms({ [`GET /public/interviews/${TOKEN}`]: interview, [`POST /public/interviews/${TOKEN}/events`]: null });
    const { unmount } = render(<LiveCandidateInterviewView token={TOKEN} />);
    await waitFor(() => expect(reports(bcms, "events")).toEqual([{ type: "opened" }]));
    unmount();
    render(<LiveCandidateInterviewView token={TOKEN} />);
    expect(await screen.findByText(/agree to my answers being shared/)).toBeTruthy();
    expect(reports(bcms, "events")).toHaveLength(1);
  });

  it("asks for another way to take part", async () => {
    const bcms = fakeBcms({ [`GET /public/interviews/${TOKEN}`]: interview, [`POST /public/interviews/${TOKEN}/events`]: null });
    render(<LiveCandidateInterviewView token={TOKEN} />);
    await userEvent.click(await screen.findByRole("button", { name: /another way to take part/ }));
    await userEvent.type(within(screen.getByRole("dialog")).getByRole("textbox", { name: "Your message" }), "I need a phone call");
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Send" }));
    expect(await screen.findByText(/will contact you about an alternative/)).toBeTruthy();
    await waitFor(() => expect(reports(bcms, "events")).toContainEqual({ type: "consent_declined", note: "I need a phone call" }));
  });

  it("reports a problem, asking to reschedule", async () => {
    const bcms = fakeBcms({ [`GET /public/interviews/${TOKEN}`]: interview, [`POST /public/interviews/${TOKEN}/events`]: null });
    render(<LiveCandidateInterviewView token={TOKEN} />);
    await startInterview();
    await userEvent.click(await screen.findByRole("button", { name: /Report a problem/ }));
    const dialog = screen.getByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox", { name: "What happened?" }), "My laptop is failing");
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "I would like to reschedule" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(reports(bcms, "events")).toContainEqual({ type: "reschedule_requested", note: "My laptop is failing" }),
    );
  });

  it("follows the vacancy's camera setting and records the candidate's agreement", async () => {
    const bcms = fakeBcms({
      [`GET /public/interviews/${TOKEN}`]: { ...interview, camera: "required" },
      [`POST /public/interviews/${TOKEN}/events`]: null,
      [`POST /public/interviews/${TOKEN}/camera`]: null,
    });
    render(<LiveCandidateInterviewView token={TOKEN} />);
    await screen.findByText(/agree to my answers being shared/);
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "Continue to equipment check" }));
    expect(await screen.findByRole("heading", { name: "Camera required" })).toBeTruthy();
    await userEvent.click(screen.getByRole("checkbox", { name: "I agree to use my camera" }));
    await userEvent.click(screen.getByRole("button", { name: "Turn on camera" }));
    await waitFor(() => expect(reports(bcms, "camera")).toContainEqual({ type: "agreed" }));
  });

  it("says when the recruitment team allowed the candidate to continue without a camera", async () => {
    fakeBcms({
      [`GET /public/interviews/${TOKEN}`]: { ...interview, camera: "required", cameraWaived: true },
      [`POST /public/interviews/${TOKEN}/events`]: null,
    });
    render(<LiveCandidateInterviewView token={TOKEN} />);
    await screen.findByText(/agree to my answers being shared/);
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "Continue to equipment check" }));
    expect(await screen.findByText("The recruitment team has confirmed you can continue without a camera.")).toBeTruthy();
  });
});

describe("Removing a CV from the CV bank", () => {
  it("removes it in BCMS", async () => {
    const bcms = fakeBcms({ "POST /public/cv-bank/withdraw": () => new Response(null, { status: 204 }) });
    render(<LiveWithdrawCvView token={TOKEN} />);
    await userEvent.click(screen.getByRole("button", { name: "Remove my CV" }));
    expect(await screen.findByText("Your CV has been removed")).toBeTruthy();
    expect(bcms.sent("POST", "/public/cv-bank/withdraw")[0]!.body).toEqual({ token: TOKEN });
  });

  it("says when it was already removed", async () => {
    fakeBcms({ "POST /public/cv-bank/withdraw": refuse(404, "NOT_FOUND", "These details have already been removed") });
    render(<LiveWithdrawCvView token={TOKEN} />);
    await userEvent.click(screen.getByRole("button", { name: "Remove my CV" }));
    expect((await screen.findByRole("alert")).textContent).toContain("These details have already been removed");
  });
});
