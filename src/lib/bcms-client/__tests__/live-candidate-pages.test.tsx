import { render, screen, within } from "@testing-library/react";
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
    expect(screen.queryByRole("button", { name: /Request Support/ })).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "The biggest" }));
    expect(window.localStorage.getItem(`bcms-assessment-${TOKEN.slice(0, 24)}`)).toContain("a2");
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    await userEvent.click(screen.getByRole("button", { name: "Submit Assessment" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Submit" }));
    expect(await screen.findByText("Assessment submitted")).toBeTruthy();
    expect(bcms.sent("POST", `/public/assessments/${TOKEN}/submit`)[0]!.body).toEqual({ answers: { [Q1]: "a2" } });
    expect(window.localStorage.getItem(`bcms-assessment-${TOKEN.slice(0, 24)}`)).toBeNull();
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
    });
    render(<LiveCandidateInterviewView token={TOKEN} />);
    expect(await screen.findByText(/agree to my answers being shared with the hiring team/)).toBeTruthy();
    expect(screen.queryByText(/AI suggests scores/)).toBeNull();
    expect(screen.queryByRole("button", { name: /another way to take part/ })).toBeNull();
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "Continue to equipment check" }));
    await userEvent.click(screen.getByRole("radio", { name: /Type my answers/ }));
    await userEvent.click(screen.getByRole("button", { name: "Start Interview" }));
    await userEvent.type(await screen.findByRole("textbox", { name: "Your answer" }), "I called them the same day and fixed the order.");
    expect(screen.queryByRole("button", { name: /Report a problem/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "End Interview" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "End Interview" }));
    expect(await screen.findByText("Interview complete")).toBeTruthy();
    expect(bcms.sent("POST", `/public/interviews/${TOKEN}/submit`)[0]!.body).toEqual({
      consent: true,
      answers: { q1: "I called them the same day and fixed the order." },
    });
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
