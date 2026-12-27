import { bcmsGet, bcmsSend, type BcmsReply } from "@/lib/bcms-client";

import type { ApplicationInput, PublicVacancy } from "./vacancies";
import { CV_BANK_CONSENT, CV_BANK_MONTHS, DEFAULT_CONSENT, RecruitmentError } from "./vacancies";

/**
 * BCMS's public candidate pages (`/api/v1/public/...`): the careers vacancy and applying, the
 * assessment and written-interview links, and removing a CV from the CV bank. No sign-in: the
 * link is the credential, and the pass-through never sends a session with these calls.
 *
 * BCMS emails these addresses (its APP_URL): /careers/:slug/vacancies/:id,
 * /candidate/assessment?token=, /candidate/interview?token= and /candidate/cv-bank/withdraw?token=.
 */

const EMPLOYMENT: Record<string, string> = {
  full_time: "Full-time",
  part_time: "Part-time",
  contract: "Contract",
  temporary: "Temporary",
  internship: "Internship",
};

async function read<T>(path: string): Promise<T> {
  const reply = await bcmsGet<T>(path);
  if (!reply.ok) throw new RecruitmentError(reply.message);
  return reply.data;
}

async function send<T>(method: "POST", path: string, body?: unknown): Promise<T> {
  const reply: BcmsReply<T> = await bcmsSend<T>(method, path, body);
  if (!reply.ok) {
    const field = Object.values(reply.fields)[0];
    throw new RecruitmentError(field ? `${reply.message}: ${field}` : reply.message);
  }
  return reply.data;
}

const fill = (text: string, organisation: string) => text.replace("{organisation}", organisation).replace("{months}", String(CV_BANK_MONTHS));

/* ── careers vacancy and applying ──────────────────────────────────────── */

type BcmsPublicVacancy = {
  id: string;
  title: string;
  location: string | null;
  employmentType: string | null;
  closingDate: string | null;
  department: string | null;
  description?: string | null;
};

export async function loadCareersVacancy(slug: string, id: string): Promise<PublicVacancy> {
  const { organisation, vacancy } = await read<{ organisation: { name: string }; vacancy: BcmsPublicVacancy }>(
    `/public/careers/${encodeURIComponent(slug)}/vacancies/${encodeURIComponent(id)}`,
  );
  return {
    organisationName: organisation.name,
    title: vacancy.title,
    department: vacancy.department ?? "",
    location: vacancy.location ?? "",
    employmentType: EMPLOYMENT[vacancy.employmentType ?? ""] ?? "",
    summary: vacancy.description ?? "",
    closingDate: vacancy.closingDate ?? "",
    consentText: fill(DEFAULT_CONSENT, organisation.name),
    cvBankConsentText: fill(CV_BANK_CONSENT, organisation.name),
    // BCMS only shows open vacancies; a closed one is "not found".
    closedReason: null,
  };
}

/** An organisation's careers page: its open vacancies, newest first as BCMS lists them. */
export type CareersPage = {
  organisationName: string;
  logo: string | null;
  vacancies: { id: string; title: string; department: string; location: string; employmentType: string; closingDate: string }[];
};

export async function loadCareers(slug: string): Promise<CareersPage> {
  const { organisation, vacancies } = await read<{
    organisation: { name: string; logoUrl: string | null };
    vacancies: BcmsPublicVacancy[];
  }>(`/public/careers/${encodeURIComponent(slug)}`);
  return {
    organisationName: organisation.name,
    // BCMS gives its own address (/api/v1/...); the browser reads it through the pass-through.
    logo: organisation.logoUrl ? organisation.logoUrl.replace(/^\/api\/v1\//, "/api/bcms/v1/") : null,
    vacancies: vacancies.map((v) => ({
      id: v.id,
      title: v.title,
      department: v.department ?? "",
      location: v.location ?? "",
      employmentType: EMPLOYMENT[v.employmentType ?? ""] ?? "",
      closingDate: v.closingDate ?? "",
    })),
  };
}

/** Sends the application with the CV. BCMS emails the candidate a confirmation. */
export async function applyToCareersVacancy(slug: string, id: string, input: ApplicationInput, cvFile: File | null, keepCv: boolean) {
  if (!cvFile) throw new RecruitmentError("Attach your CV.");
  const form = new FormData();
  form.set("fullName", input.fullName.trim());
  form.set("email", input.email.trim());
  if (input.phone.trim()) form.set("phone", input.phone.trim());
  form.set("consent", String(input.consent));
  form.set("keepOnFile", String(keepCv));
  form.set("cv", cvFile);
  const { applicationId, keptOnFile } = await send<{ applicationId: string; keptOnFile: boolean }>(
    "POST",
    `/public/careers/${encodeURIComponent(slug)}/vacancies/${encodeURIComponent(id)}/apply`,
    form,
  );
  // The same reference the recruitment team sees for the application.
  return { reference: applicationId.slice(0, 8).toUpperCase(), banked: keptOnFile };
}

/* ── assessment link ───────────────────────────────────────────────────── */

export type BcmsCandidateAssessment = {
  organisation: string;
  vacancy: string;
  candidate: string;
  assessment: { name: string; purpose: string; durationMinutes: number };
  state: "not_started" | "in_progress" | "submitted" | "expired";
  expiresAt: string;
  startedAt: string | null;
  /** When the time allowed ends, extra minutes included. */
  endsAt: string | null;
  /** The vacancy's camera setting, and whether HR let this candidate continue without one. */
  camera?: "off" | "optional" | "required";
  cameraWaived?: boolean;
  /** Extra minutes HR gave on top of the assessment's own time. */
  extraMinutes?: number;
  questions?: Array<{ id: string; number: number; title: string; text: string; responseType: string; options: Array<{ id: string; text: string }> }>;
};

export type AssessmentEvent = "opened" | "support_requested" | "time_expired";
export type AssessmentCameraEvent = "agreed" | "on" | "off" | "alternative_requested";

const assessmentPath = (token: string) => `/public/assessments/${encodeURIComponent(token)}`;

export const loadAssessmentLink = (token: string) => read<BcmsCandidateAssessment>(assessmentPath(token));
/** Starts the timer and returns the questions. */
export const startAssessmentLink = (token: string) => send<BcmsCandidateAssessment>("POST", `${assessmentPath(token)}/start`);
/** Answers: the chosen option's id, or the text of a written answer. */
export const submitAssessmentLink = (token: string, answers: Record<string, string>) =>
  send<{ submitted: true }>("POST", `${assessmentPath(token)}/submit`, { answers });
/** Something on the page HR should know about (opened, asked for support, time ran out). */
export const reportAssessmentEvent = (token: string, type: AssessmentEvent, note?: string) =>
  send<null>("POST", `${assessmentPath(token)}/events`, note ? { type, note: note.slice(0, 500) } : { type });
/** The camera log: times only, never a picture. */
export const reportAssessmentCamera = (token: string, type: AssessmentCameraEvent, note?: string) =>
  send<null>("POST", `${assessmentPath(token)}/camera`, note ? { type, note: note.slice(0, 500) } : { type });

/* ── written interview link ────────────────────────────────────────────── */

export type BcmsCandidateInterview = {
  organisation: string;
  vacancy: string;
  /** The vacancy's camera setting, and whether HR let this candidate continue without one. */
  camera?: "off" | "optional" | "required";
  cameraWaived?: boolean;
  candidate: string;
  state: "open" | "submitted" | "expired";
  expiresAt: string;
  questions: Array<{ id: string; text: string }>;
};

const interviewPath = (token: string) => `/public/interviews/${encodeURIComponent(token)}`;

export const loadInterviewLink = (token: string) => read<BcmsCandidateInterview>(interviewPath(token));
export const submitInterviewLink = (token: string, answers: Record<string, string>) =>
  send<{ submitted: true }>("POST", `${interviewPath(token)}/submit`, { consent: true, answers });

export type InterviewEvent = "opened" | "technical_issue" | "reschedule_requested" | "consent_declined";

/** What the candidate's interview page reports; requests also reach the hiring team. */
export const reportInterviewEvent = (token: string, type: InterviewEvent, note?: string) =>
  send<null>("POST", `${interviewPath(token)}/events`, note ? { type, note: note.slice(0, 500) } : { type });

/** The interview's camera log: times only, never a picture. */
export const reportInterviewCamera = (token: string, type: AssessmentCameraEvent, note?: string) =>
  send<null>("POST", `${interviewPath(token)}/camera`, note ? { type, note: note.slice(0, 500) } : { type });

/* ── CV bank ───────────────────────────────────────────────────────────── */

/** Deletes the person's CV bank entry. BCMS answers "already removed" for a used link. */
export async function withdrawFromCvBank(token: string) {
  await send<null>("POST", "/public/cv-bank/withdraw", { token });
}
