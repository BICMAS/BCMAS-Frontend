import type { CvAnalysis } from "@ai/contracts";

import { rubricFromBcms } from "@/features/assessment-library/services/live-library";
import type { RoleRecord } from "@/features/roles/types";
import { bcmsDownload, bcmsFile, bcmsGet, bcmsSend, query, type BcmsReply } from "@/lib/bcms-client";
import type { BcmsUser, JobRoleSummary } from "@/lib/bcms-client/types";

import type {
  Application,
  ApplicationStage,
  AssessmentRef,
  AttemptEvent,
  CameraEvent,
  CameraLog,
  CameraPolicy,
  CvBankEntry,
  EmploymentType,
  HmDecision,
  InterviewEvent,
  LiveAttempt,
  LiveInterview,
  OutboxEmail,
  SavedCvAnalysis,
  Vacancy,
  VacancyEvent,
  VacancyStatus,
} from "../types";
import type { CvBankInput } from "./cv-bank";
import { extractCvText } from "./cv-text";
import {
  DEFAULT_CONSENT,
  dropLiveRecord,
  putLiveEmails,
  putLiveRecord,
  RecruitmentError,
  showLiveRecords,
  type LiveRecruitmentOptions,
  type VacancyDetails,
} from "./vacancies";

/**
 * Recruitment records from BCMS (`/vacancies`, `/applications`, `/cv-bank`) in the shapes the
 * recruitment screens use, and the commands that change them there.
 *
 * BCMS keeps the vacancy's consent wording, AI-avatar interview stage and camera setting, the
 * reason a vacancy was closed, saved CV analyses and CV bank fit checks, HR's referrals for human
 * review and a log of the emails sent to candidates. Not in BCMS, and so empty or hidden when live:
 * pass-mark approval snapshots beyond the one decision, and CV text kept in the browser (it is read
 * from the CV file when an analysis runs). A vacancy's department is matched to BCMS's departments
 * by name.
 *
 * BCMS works out each candidate's outcome (qualified, not progressed or still pending) and keeps the
 * Hiring Manager's decisions: the list has the latest one, a candidate's own record has them all.
 */

type Person = { id: string; name: string; email?: string } | null;
type Pagination = { page: number; totalPages: number };

export type BcmsVacancy = {
  id: string;
  title: string;
  description: string | null;
  location: string | null;
  employmentType: string | null;
  openings: number;
  closingDate: string | null;
  status: string;
  returnNote: string | null;
  jobRole: { id: string; title: string } | null;
  department: { id: string; name: string } | null;
  assessment: { id: string; name: string; status: string; durationMinutes: number | null; passMark: number | null } | null;
  /** null when the vacancy uses BCMS's default wording (defaultConsentText). */
  consentText?: string | null;
  defaultConsentText?: string;
  interview?: {
    enabled: boolean;
    passMark: number | null;
    questionSet: { id: string; name: string; status: string; version?: number | null } | null;
  };
  camera?: CameraPolicy;
  closeReason?: string | null;
  hiringManager: Person;
  createdBy: Person;
  submittedAt: string | null;
  decidedAt: string | null;
  publishedAt: string | null;
  closedAt: string | null;
  createdAt: string;
};

export type BcmsApplication = {
  id: string;
  vacancy: { id: string; title: string };
  fullName: string;
  email: string;
  phone: string | null;
  status: string;
  assessmentScore: number | null;
  hasCv: boolean;
  appliedAt: string;
  updatedAt: string;
  /** Where the candidate stands for the Hiring Manager. */
  outcome?: "qualified" | "not_progressed" | "pending" | "human_review";
  /** Whether the assessment score reached the pass mark; null without both. */
  passed?: boolean | null;
  /** HR's referral of a below-pass-mark candidate to the Hiring Manager. */
  referral?: { reason: string; by: { id: string | null; name: string | null }; at: string } | null;
  /** The latest saved CV analysis. */
  cvAnalysis?: BcmsCvAnalysis | null;
  /** Only in the detail: the consent wording the candidate agreed to. */
  consentText?: string;
  /** The latest Hiring Manager decision, in the list. */
  hiringDecision?: BcmsHiringDecision | null;
  /** Only in the detail. */
  hiringDecisions?: BcmsHiringDecision[];
  cvFileName?: string | null;
  consentAt?: string | null;
  notes?: Array<{ id: string; text: string; author: { id: string; name: string } | null; createdAt: string }>;
  /** Only in the detail: the candidate's assessment attempts, newest first. */
  assessments?: BcmsCandidateAssessment[];
  /** Only in the detail: the candidate's written interviews, newest first. */
  interviews?: BcmsInterview[];
  /** HR's flag that the CV's text could not be read properly. */
  cvIssue?: { note: string; by: { id: string | null; name: string | null }; at: string } | null;
};

/** A written interview in BCMS's application detail; answers are marked 0-5 by a person. */
export type BcmsInterview = Omit<LiveInterview, "questions" | "score" | "passed" | "awaitingMarking" | "events" | "camera"> & {
  questions: Array<{
    id: string;
    text: string;
    answer?: string | null;
    maxScore?: number;
    mark?: {
      score: number;
      maxScore: number;
      comment: string | null;
      scoredById: string | null;
      scoredByName: string | null;
      scoredAt: string;
    } | null;
  }>;
  score?: number | null;
  passed?: boolean | null;
  awaitingMarking?: number;
  events?: BcmsAttemptEvent[];
  camera?: BcmsCameraLog;
};

export function interviewFromBcms(i: BcmsInterview): LiveInterview {
  return {
    id: i.id,
    state: i.state,
    invitedAt: i.invitedAt,
    expiresAt: i.expiresAt,
    submittedAt: i.submittedAt,
    questions: i.questions.map((q) => ({
      id: q.id,
      text: q.text,
      answer: q.answer ?? null,
      maxScore: q.maxScore ?? 5,
      mark: q.mark
        ? { score: q.mark.score, maxScore: q.mark.maxScore, comment: q.mark.comment, by: q.mark.scoredByName ?? "", at: q.mark.scoredAt }
        : null,
    })),
    score: i.score ?? null,
    passed: i.passed ?? null,
    awaitingMarking: i.awaitingMarking ?? 0,
    events: (i.events ?? []).map((e) => ({ type: e.type as InterviewEvent["type"], at: e.at, note: eventNote(e) })),
    camera: cameraFromBcms(i.camera),
  };
}

/** An assessment attempt in BCMS's application detail. */
export type BcmsCandidateAssessment = {
  id: string;
  assessment: { id: string; name: string };
  state: LiveAttempt["state"];
  invitedAt: string;
  expiresAt: string;
  startedAt: string | null;
  submittedAt: string | null;
  score: number | null;
  correct: number | null;
  total: number | null;
  version: number | null;
  passed: boolean | null;
  late: boolean;
  awaitingMarking: number;
  extraTime?: Array<{ minutes: number; reason: string; by: { id: string | null; name: string | null }; at: string }>;
  events?: BcmsAttemptEvent[];
  camera?: BcmsCameraLog;
  written: Array<{
    questionId: string;
    title: string;
    text: string;
    rubric: string | null;
    answer: string | null;
    maxScore: number;
    mark: { score: number; maxScore: number; comment: string | null; scoredById: string | null; scoredByName: string | null; scoredAt: string } | null;
  }>;
};

type BcmsAttemptEvent = { type: string; at: string; note: string | null; by: { id: string | null; name: string | null } | null };

/** The camera log BCMS keeps for an assessment attempt or an interview. */
type BcmsCameraLog = {
  policy: CameraPolicy;
  agreedAt: string | null;
  waived: { by: { id: string | null; name: string | null }; at: string; reason: string } | null;
  on: boolean;
  events: BcmsAttemptEvent[];
};

/** An event's note for HR, with who did it when HR did. */
const eventNote = (e: BcmsAttemptEvent) => [e.by?.name ? `by ${e.by.name}` : "", e.note ?? ""].filter(Boolean).join(": ") || undefined;

/** The camera log for HR; null when the vacancy has no camera. */
function cameraFromBcms(c: BcmsCameraLog | undefined): CameraLog | null {
  if (!c || c.policy === "off") return null;
  return {
    policy: c.policy,
    agreedAt: c.agreedAt,
    waived: c.waived ? { by: c.waived.by.name ?? "", at: c.waived.at, reason: c.waived.reason } : null,
    on: c.on,
    events: c.events.map((e) => ({ type: e.type as CameraEvent["type"], at: e.at, note: eventNote(e) })),
  };
}

export function attemptFromBcms(c: BcmsCandidateAssessment): LiveAttempt {
  return {
    id: c.id,
    assessmentName: c.assessment.name,
    version: c.version,
    state: c.state,
    invitedAt: c.invitedAt,
    expiresAt: c.expiresAt,
    startedAt: c.startedAt,
    submittedAt: c.submittedAt,
    score: c.score,
    correct: c.correct,
    total: c.total,
    passed: c.passed,
    late: c.late,
    awaitingMarking: c.awaitingMarking,
    extraTime: (c.extraTime ?? []).map((x) => ({ minutes: x.minutes, reason: x.reason, by: x.by.name ?? "", at: x.at })),
    events: (c.events ?? []).map((e) => ({ type: e.type as AttemptEvent["type"], at: e.at, note: eventNote(e) })),
    camera: cameraFromBcms(c.camera),
    written: c.written.map((w) => ({
      questionId: w.questionId,
      title: w.title,
      text: w.text,
      rubric: rubricFromBcms(w.rubric ?? ""),
      answer: w.answer,
      maxScore: w.maxScore,
      mark: w.mark
        ? { score: w.mark.score, maxScore: w.mark.maxScore, comment: w.mark.comment ?? "", by: w.mark.scoredByName ?? "", at: w.mark.scoredAt }
        : null,
    })),
  };
}

export type BcmsHiringDecision = {
  id: string;
  decision: "selected" | "hold" | "not_progressed" | "override";
  note: string;
  override: { from: "qualified" | "not_progressed"; to: "qualified" | "not_progressed" } | null;
  by: { id: string | null; name: string };
  at: string;
};

export type BcmsCvAnalysis = { result: CvAnalysis; roleTitle: string; analysedAt: string; analysedBy: { id: string | null; name: string | null } };

export type BcmsCvEntry = {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  skills: string[];
  notes: string;
  cvFileName: string | null;
  source: string;
  consentAt: string;
  consentUntil: string;
  lastInvitedAt: string | null;
  createdAt: string;
  /** How well the CV fits each vacancy it was checked against, newest first. */
  fitChecks?: Array<BcmsCvAnalysis & { vacancy: { id: string; title: string } }>;
};

export type BcmsEmail = {
  id: string;
  to: string;
  subject: string;
  kind: string;
  status: "sent" | "failed";
  sentAt: string;
  applicationId: string | null;
};

type BcmsOrgAssessment = { id: string; name: string; status: string; durationMinutes: number | null; questionCount?: number; version?: number };
type Department = { id: string; name: string };

/* ── user ids ──────────────────────────────────────────────────────────── */

/** Signed-in BCMS people have app ids "live-<BCMS id>" (see sessionUserFrom). */
export const appUserId = (bcmsId: string) => `live-${bcmsId}`;
export const bcmsUserId = (appId: string) => appId.replace(/^live-/, "");

/* ── mapping ───────────────────────────────────────────────────────────── */

const EMPLOYMENT: Record<string, EmploymentType> = {
  full_time: "Full-time",
  part_time: "Part-time",
  contract: "Contract",
  temporary: "Temporary",
  internship: "Internship",
};
const EMPLOYMENT_CODE = Object.fromEntries(Object.entries(EMPLOYMENT).map(([code, label]) => [label, code])) as Record<EmploymentType, string>;

const VACANCY_STATUS: Record<string, VacancyStatus> = {
  draft: "draft",
  returned: "draft",
  awaiting_approval: "pending_approval",
  approved: "approved",
  published: "published",
  paused: "paused",
  closed: "closed",
};

function assessmentRef(a: { id: string; name: string; durationMinutes?: number | null; version?: number | null }, itemCount = 0): AssessmentRef {
  return { assessmentId: a.id, version: String(a.version || 1), name: a.name, itemCount, durationMinutes: a.durationMinutes ?? 0 };
}

/** BCMS's default consent wording, as its vacancies report it. */
let defaultConsent: string | null = null;

const savedAnalysis = (a: BcmsCvAnalysis): SavedCvAnalysis => ({
  result: a.result,
  analysedAt: a.analysedAt,
  analysedBy: a.analysedBy?.name ?? "BCMS",
  roleTitle: a.roleTitle,
});

export function vacancyFromBcms(v: BcmsVacancy, organisationId: string): Vacancy {
  const status = VACANCY_STATUS[v.status] ?? "draft";
  const ref = v.assessment ? assessmentRef(v.assessment) : null;
  const questionSet = v.interview?.questionSet ? assessmentRef(v.interview.questionSet) : null;
  if (v.defaultConsentText) defaultConsent = v.defaultConsentText;
  const decided = v.decidedAt && ["approved", "published", "paused", "closed"].includes(v.status);
  const history: VacancyEvent[] = [];
  const event = (action: VacancyEvent["action"], at: string | null, actor: string, note?: string) => {
    if (at) history.push({ id: `${v.id}-${action}`, action, actor, at, ...(note ? { note } : {}) });
  };
  event("Created", v.createdAt, v.createdBy?.name ?? "");
  event("Sent for approval", v.submittedAt, v.createdBy?.name ?? "");
  if (v.decidedAt) event(v.status === "returned" ? "Returned for changes" : "Approved", v.decidedAt, v.hiringManager?.name ?? "", v.returnNote ?? undefined);
  event("Published", v.publishedAt, v.createdBy?.name ?? "");
  event("Closed", v.closedAt, v.createdBy?.name ?? "", v.closeReason ?? undefined);
  return {
    id: v.id,
    organisationId,
    title: v.title,
    department: v.department?.name ?? "",
    location: v.location ?? "",
    employmentType: EMPLOYMENT[v.employmentType ?? ""] ?? "Full-time",
    openings: v.openings,
    summary: v.description ?? "",
    closingDate: v.closingDate ?? "",
    roleId: v.jobRole?.id ?? null,
    roleTitle: v.jobRole?.title ?? null,
    assessment: ref,
    stages: {
      assessment: { enabled: ref !== null, threshold: v.assessment?.passMark ?? null },
      interview: { enabled: v.interview?.enabled ?? false, threshold: v.interview?.passMark ?? null, questionSet },
    },
    camera: v.camera ?? "off",
    consentText: v.consentText ?? v.defaultConsentText ?? DEFAULT_CONSENT,
    hiringManager: v.hiringManager ? { userId: appUserId(v.hiringManager.id), name: v.hiringManager.name } : null,
    owner: v.createdBy?.name ?? "",
    status,
    approvals: decided
      ? [
          {
            version: 1,
            assessment: v.assessment?.passMark ?? null,
            interview: v.interview?.enabled ? v.interview.passMark : null,
            assessmentRef: ref,
            interviewRef: v.interview?.enabled ? questionSet : null,
            approvedBy: v.hiringManager?.name ?? "",
            approvedAt: v.decidedAt!,
          },
        ]
      : [],
    publicToken: null,
    history: history.sort((a, b) => a.at.localeCompare(b.at)),
    createdAt: v.createdAt,
  };
}

function stageOf(a: BcmsApplication): ApplicationStage {
  switch (a.status) {
    case "new":
      return "new_application";
    case "screening":
      return "cv_analysis";
    case "assessment":
      return a.assessmentScore === null ? "assessment_invited" : "assessment_completed";
    case "interview":
      return "avatar_invited";
    case "offer":
    case "hired":
      return "qualified";
    default:
      return "not_progressed";
  }
}

function decisionFromBcms(d: BcmsHiringDecision): HmDecision {
  return {
    id: d.id,
    decision: d.decision,
    note: d.note,
    by: d.by.name,
    at: d.at,
    ...(d.override ? { override: { ...d.override, reason: d.note } } : {}),
  };
}

/** Application statuses that end it: nothing more can happen. */
const CLOSED = ["hired", "rejected", "withdrawn"];

/**
 * A below-pass-mark result HR may still refer to the Hiring Manager (BCMS's human review), or one
 * already referred. Null otherwise.
 */
function proposedOutcomeOf(a: BcmsApplication, decided: boolean): Application["proposedOutcome"] {
  const referral = a.referral
    ? { by: a.referral.by?.name ?? "HR", at: a.referral.at, reason: a.referral.reason }
    : null;
  const below = a.outcome === "not_progressed" && a.passed === false && !decided && !CLOSED.includes(a.status);
  if (!referral && !below) return null;
  return {
    stage: "assessment",
    reason: `Scored ${a.assessmentScore ?? 0}%, below the pass mark.`,
    at: referral?.at ?? a.updatedAt,
    referral,
  };
}

export function applicationFromBcms(a: BcmsApplication, organisationId: string): Application {
  // BCMS's outcome (pass mark, overrides, human review) decides; otherwise the status does.
  const stage =
    a.outcome === "qualified" || a.outcome === "not_progressed" || a.outcome === "human_review" ? a.outcome : stageOf(a);
  const decisions = a.hiringDecisions ?? (a.hiringDecision ? [a.hiringDecision] : []);
  return {
    id: a.id,
    reference: a.id.slice(0, 8).toUpperCase(),
    vacancyId: a.vacancy.id,
    organisationId,
    fullName: a.fullName,
    email: a.email,
    phone: a.phone,
    cv: { fileName: a.cvFileName ?? (a.hasCv ? "CV" : ""), sizeBytes: 0, mimeType: "" },
    consentText: a.consentText ?? "",
    consentAt: a.consentAt ?? a.appliedAt,
    submittedAt: a.appliedAt,
    stage,
    thresholdVersion: 1,
    possibleDuplicateOf: null,
    cvText: null,
    cvAnalysis: a.cvAnalysis ? savedAnalysis(a.cvAnalysis) : null,
    extractionIssue: a.cvIssue ? { note: a.cvIssue.note, by: a.cvIssue.by.name ?? "", at: a.cvIssue.at } : null,
    notes: (a.notes ?? []).map((n) => ({ id: n.id, text: n.text, author: n.author?.name ?? "BCMS", at: n.createdAt })),
    proposedOutcome: proposedOutcomeOf(a, decisions.length > 0),
    decisions: decisions.map(decisionFromBcms),
    stageHistory: [{ stage, at: a.updatedAt, actor: "" }],
    bcmsStatus: a.status,
    ...(a.assessments ? { liveAssessments: a.assessments.map(attemptFromBcms) } : {}),
    ...(a.interviews
      ? {
          liveInterviews: a.interviews.map(interviewFromBcms),
        }
      : {}),
  };
}

/** The stages BCMS lets HR move an application between; hired, rejected and withdrawn are final. */
export const MOVABLE_STAGES = [
  { status: "new", label: "New" },
  { status: "screening", label: "Screening" },
  { status: "assessment", label: "Assessment" },
  { status: "interview", label: "Interview" },
  { status: "offer", label: "Offer" },
] as const;
export const canMoveStage = (a: Pick<Application, "bcmsStatus">) => MOVABLE_STAGES.some((s) => s.status === a.bcmsStatus);

export function cvEntryFromBcms(e: BcmsCvEntry, organisationId: string): CvBankEntry {
  return {
    id: e.id,
    organisationId,
    fullName: e.fullName,
    email: e.email,
    phone: e.phone,
    location: null,
    headline: e.skills.length ? e.skills.join(", ") : null,
    cv: { fileName: e.cvFileName ?? "", sizeBytes: 0, mimeType: "" },
    cvText: null,
    source: e.source === "application" ? "application" : "hr_added",
    applicationId: null,
    fromVacancy: null,
    consentText: "",
    consentAt: e.consentAt,
    consentRecordedBy: e.source === "application" ? "Candidate" : "HR",
    consentNote: e.notes || null,
    addedAt: e.createdAt,
    expiresAt: e.consentUntil,
    withdrawToken: "",
    matches: (e.fitChecks ?? []).map((f) => ({ vacancyId: f.vacancy.id, vacancyTitle: f.vacancy.title, analysis: savedAnalysis(f) })),
    invitations: [],
    history: [],
  };
}

const EMAIL_KIND: Record<string, OutboxEmail["kind"]> = {
  application_received: "application_confirmation",
  assessment_invite: "assessment_invitation",
  interview_invite: "interview_invitation",
  decision: "shortlist_outcome",
  hiring_decision: "shortlist_outcome",
  cv_bank_added: "cv_bank_added",
  cv_bank_invite: "cv_bank_invitation",
};

/** A logged email. BCMS keeps no body, because its links are personal. */
export function emailFromBcms(
  e: BcmsEmail,
  organisationId: string,
  about: { vacancyId?: string | null; cvBankEntryId?: string },
): OutboxEmail {
  return {
    id: e.id,
    organisationId,
    vacancyId: about.vacancyId ?? null,
    applicationId: e.applicationId,
    to: e.to,
    subject: e.status === "failed" ? `${e.subject} (not delivered)` : e.subject,
    body: "",
    kind: EMAIL_KIND[e.kind] ?? "shortlist_outcome",
    ...(about.cvBankEntryId ? { cvBankEntryId: about.cvBankEntryId } : {}),
    at: e.sentAt,
  };
}

/** A BCMS job role as the vacancy editor's role profile; its skills are not loaded. */
function roleFromBcms(r: JobRoleSummary): RoleRecord {
  return {
    id: r.id,
    title: r.title,
    departmentId: r.department?.id ?? "",
    departmentName: r.department?.name ?? "No department",
    employeeCount: 0,
    status: "published",
    updatedAt: "",
    overview: "",
    technicalSkills: [],
    behaviouralSkills: [],
    mappedEmployees: [],
    profileVersions: [],
  };
}

/* ── loading ───────────────────────────────────────────────────────────── */

async function read<T>(path: string): Promise<T> {
  const reply = await bcmsGet<T>(path);
  if (!reply.ok) throw reply;
  return reply.data;
}

/** Every page of a paged list. */
async function readAll<T, K extends string>(path: string, key: K, extra: Record<string, string> = {}): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; page <= 50; page += 1) {
    const data = await read<Record<K, T[]> & { pagination?: Pagination }>(`${path}${query({ ...extra, page, pageSize: 100 })}`);
    rows.push(...data[key]);
    if (!data.pagination || page >= data.pagination.totalPages) break;
  }
  return rows;
}

/** A pick list the person may not be allowed to read: empty rather than an error. */
async function optional<T>(load: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await load();
  } catch {
    return fallback;
  }
}

let departments: Department[] = [];

/**
 * Whether HR can send (or send again) the written interview: the vacancy uses one with a question set, the
 * application is still open and out of human review, and, when the vacancy has an assessment, the candidate
 * met its pass mark. Once the candidate has submitted, there is nothing to send.
 */
export function liveInterviewInvite(candidate: Application, vacancy: Vacancy | null | undefined): { questionSetId: string; resend: boolean } | null {
  const questionSetId = vacancy?.stages.interview.enabled ? vacancy.stages.interview.questionSet?.assessmentId : undefined;
  if (!vacancy || !questionSetId) return null;
  if (["hired", "rejected", "withdrawn"].includes(candidate.bcmsStatus ?? "") || candidate.stage === "human_review") return null;
  if (vacancy.stages.assessment.enabled && !candidate.liveAssessments?.some((a) => a.passed === true)) return null;
  const latest = candidate.liveInterviews?.[0];
  if (latest?.state === "submitted") return null;
  return { questionSetId, resend: !!latest };
}

/** BCMS takes 1 to 10 interview questions of 10 to 1,000 characters each. */
const MAX_INTERVIEW_QUESTIONS = 10;

/** The interview questions from the question set: its written questions, or every question if it has none. */
async function interviewQuestions(questionSetId: string) {
  const reply = await bcmsGet<{ assessment: { questions: Array<{ title: string; text: string; responseType: string }> } }>(
    `/org-assessments/${questionSetId}`,
  );
  if (!reply.ok) throw new RecruitmentError(`Could not load the interview questions: ${reply.message}`);
  const { assessment } = reply.data;
  const written = assessment.questions.filter((q) => q.responseType === "WRITTEN");
  const questions = (written.length ? written : assessment.questions).map((q) => q.text.trim() || q.title.trim()).filter(Boolean);
  if (!questions.length) throw new RecruitmentError("The interview question set has no questions.");
  if (questions.length > MAX_INTERVIEW_QUESTIONS) {
    throw new RecruitmentError(`A written interview can have at most ${MAX_INTERVIEW_QUESTIONS} questions; this question set has ${questions.length}.`);
  }
  if (questions.some((q) => q.length < 10)) throw new RecruitmentError("Each interview question needs at least 10 characters.");
  return questions;
}

/** Loads the organisation's vacancies, candidates, CV bank and the editor's pick lists from BCMS. */
export async function loadLiveRecruitment(organisationId: string) {
  const [vacancies, applications, cvBank] = await Promise.all([
    readAll<BcmsVacancy, "vacancies">("/vacancies", "vacancies"),
    readAll<BcmsApplication, "applications">("/applications", "applications"),
    readAll<BcmsCvEntry, "entries">("/cv-bank", "entries"),
  ]);
  const [roles, users, assessments, depts] = await Promise.all([
    optional(() => read<{ jobRoles: JobRoleSummary[] }>("/job-roles").then((d) => d.jobRoles.filter((r) => r.isActive && r.status === "published")), []),
    optional(() => read<{ users: BcmsUser[] }>("/users").then((d) => d.users.filter((u) => u.isActive && u.status === "active")), []),
    optional(() => read<{ assessments: BcmsOrgAssessment[] }>("/org-assessments?status=approved").then((d) => d.assessments), []),
    optional(() => read<{ departments: Department[] }>("/org/departments").then((d) => d.departments), []),
  ]);
  departments = depts;
  const options: LiveRecruitmentOptions = {
    roles: roles.map(roleFromBcms),
    managers: users.map((u) => ({ userId: appUserId(u.id), name: `${u.firstName} ${u.lastName}`.trim(), jobTitle: u.role?.name ?? "" })),
    assessments: assessments.map((a) => assessmentRef(a, a.questionCount ?? 0)),
    // BCMS accepts any approved organisation assessment as the interview's questions.
    interviewSets: assessments.map((a) => assessmentRef(a, a.questionCount ?? 0)),
  };
  showLiveRecords(
    organisationId,
    {
      vacancies: vacancies.map((v) => vacancyFromBcms(v, organisationId)),
      applications: applications.map((a) => applicationFromBcms(a, organisationId)),
      cvBank: cvBank.map((e) => cvEntryFromBcms(e, organisationId)),
    },
    options,
  );
}

/** A candidate's notes, CV file name and consent wording, which only the detail has, and their emails. */
export async function loadLiveCandidate(organisationId: string, id: string) {
  const [reply, emails] = await Promise.all([
    bcmsGet<{ application: BcmsApplication }>(`/applications/${id}`),
    bcmsGet<{ emails: BcmsEmail[] }>(`/applications/${id}/emails`),
  ]);
  if (reply.ok) {
    putLiveRecord("applications", applicationFromBcms(reply.data.application, organisationId));
    if (emails.ok) putLiveEmails(emails.data.emails.map((e) => emailFromBcms(e, organisationId, { vacancyId: reply.data.application.vacancy.id })));
  }
}

/** The emails sent about a vacancy's candidates. */
export async function loadLiveVacancyEmails(organisationId: string, vacancyId: string) {
  const reply = await bcmsGet<{ emails: BcmsEmail[] }>(`/vacancies/${vacancyId}/emails`);
  if (reply.ok) putLiveEmails(reply.data.emails.map((e) => emailFromBcms(e, organisationId, { vacancyId })));
}

/** The emails sent to someone in the CV bank. */
export async function loadLiveCvBankEmails(organisationId: string, entryId: string) {
  const reply = await bcmsGet<{ emails: BcmsEmail[] }>(`/cv-bank/${entryId}/emails`);
  if (reply.ok) putLiveEmails(reply.data.emails.map((e) => emailFromBcms(e, organisationId, { cvBankEntryId: entryId })));
}

/* ── CV analysis inputs ────────────────────────────────────────────────── */

type ProfileSkill = { name: string; category: string | null; requiredLevel: number | null; isApproved?: boolean };

/**
 * What a vacancy's role profile asks for, from BCMS, to compare a CV with. Null when the vacancy
 * has no role or the role has no accepted skills.
 */
export async function liveCvRequirements(vacancy: Pick<Vacancy, "roleId" | "roleTitle">) {
  if (!vacancy.roleId) return null;
  const reply = await bcmsGet<{ jobRole: { title: string; skills: ProfileSkill[] } }>(`/job-roles/${vacancy.roleId}`);
  if (!reply.ok) throw new RecruitmentError(reply.message);
  const skills = reply.data.jobRole.skills.filter((s) => s.isApproved !== false);
  if (!skills.length) return null;
  return {
    roleTitle: reply.data.jobRole.title,
    requirements: skills.map((s) => ({
      skill_name: s.name,
      category: s.category === "behavioural" ? ("behavioural" as const) : ("technical" as const),
      target_level: s.requiredLevel ? `Level ${s.requiredLevel}` : null,
    })),
  };
}

/** The text of a CV kept in BCMS, read in the browser. Null when it has none (e.g. a scanned PDF). */
export async function liveCvText(kind: "applications" | "cv-bank", id: string, fileName: string) {
  const file = await bcmsFile(`/${kind}/${id}/cv`);
  if (typeof file === "string") throw new RecruitmentError(file);
  return extractCvText(new File([file], fileName || "cv", { type: file.type }));
}

/* ── commands ──────────────────────────────────────────────────────────── */

/** Sends a change; a refusal becomes the error the screens already show. */
async function send<T>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  const reply: BcmsReply<T> = await bcmsSend<T>(method, path, body);
  if (!reply.ok) {
    const field = Object.values(reply.fields)[0];
    throw new RecruitmentError(field ? `${reply.message}: ${field}` : reply.message);
  }
  return reply.data;
}

const departmentId = (name: string) => departments.find((d) => d.name.trim().toLowerCase() === name.trim().toLowerCase())?.id ?? null;

/** BCMS's default wording (or the app's, which a new vacancy starts with) is sent as null: "use the default". */
function consentFor(text: string) {
  const t = text.trim();
  return !t || t === DEFAULT_CONSENT.trim() || t === defaultConsent?.trim() ? null : t;
}

/** The editor's details as BCMS fields. Once approved, BCMS only lets these few change. */
function vacancyBody(details: VacancyDetails, onlyLiveFields: boolean) {
  const live = {
    openings: details.openings,
    closingDate: details.closingDate || null,
    hiringManagerUserId: details.hiringManager ? bcmsUserId(details.hiringManager.userId) : null,
  };
  if (onlyLiveFields) return live;
  return {
    ...live,
    title: details.title.trim(),
    description: details.summary.trim(),
    location: details.location.trim(),
    employmentType: EMPLOYMENT_CODE[details.employmentType],
    jobRoleId: details.roleId,
    departmentId: departmentId(details.department),
    assessmentId: details.stages.assessment.enabled ? details.assessment?.assessmentId ?? null : null,
    consentText: consentFor(details.consentText),
    interview: {
      enabled: details.stages.interview.enabled,
      passMark: details.stages.interview.enabled ? details.stages.interview.threshold : null,
      questionSetId: details.stages.interview.enabled ? details.stages.interview.questionSet?.assessmentId ?? null : null,
    },
    // The camera only matters with an assessment or interview.
    camera: details.stages.assessment.enabled || details.stages.interview.enabled ? details.camera : "off",
  };
}

async function vacancyChange(organisationId: string, path: string, body?: unknown) {
  const { vacancy } = await send<{ vacancy: BcmsVacancy }>("POST", path, body);
  putLiveRecord("vacancies", vacancyFromBcms(vacancy, organisationId));
}

export const liveRecruitment = {
  async createVacancy(organisationId: string, details: VacancyDetails) {
    const { vacancy } = await send<{ vacancy: BcmsVacancy }>("POST", "/vacancies", vacancyBody(details, false));
    putLiveRecord("vacancies", vacancyFromBcms(vacancy, organisationId));
    return vacancy.id;
  },
  async updateVacancy(organisationId: string, current: Vacancy, details: VacancyDetails) {
    const { vacancy } = await send<{ vacancy: BcmsVacancy }>("PATCH", `/vacancies/${current.id}`, vacancyBody(details, current.status !== "draft"));
    putLiveRecord("vacancies", vacancyFromBcms(vacancy, organisationId));
  },
  /** Deletes a draft vacancy. BCMS refuses anything past draft. The caller drops the record after leaving its page. */
  async deleteVacancy(id: string) {
    await send<null>("DELETE", `/vacancies/${id}`);
  },
  sendForApproval: (organisationId: string, id: string) => vacancyChange(organisationId, `/vacancies/${id}/submit`),
  approve: (organisationId: string, id: string) => vacancyChange(organisationId, `/vacancies/${id}/approve`),
  returnForChanges: (organisationId: string, id: string, note: string) => vacancyChange(organisationId, `/vacancies/${id}/return`, { note }),
  /** Publishes an approved vacancy, or reopens a paused one. */
  publish: (organisationId: string, id: string) => vacancyChange(organisationId, `/vacancies/${id}/publish`),
  pause: (organisationId: string, id: string) => vacancyChange(organisationId, `/vacancies/${id}/pause`),
  close: (organisationId: string, id: string, reason: string) =>
    vacancyChange(organisationId, `/vacancies/${id}/close`, reason.trim() ? { reason: reason.trim() } : {}),

  async addNote(organisationId: string, id: string, text: string) {
    const { application } = await send<{ application: BcmsApplication }>("POST", `/applications/${id}/notes`, { text });
    putLiveRecord("applications", applicationFromBcms(application, organisationId));
  },
  async moveStage(organisationId: string, id: string, status: string) {
    const { application } = await send<{ application: BcmsApplication }>("POST", `/applications/${id}/stage`, { status });
    putLiveRecord("applications", applicationFromBcms(application, organisationId));
  },
  /** The Hiring Manager's decision. BCMS emails the candidate when they are selected or not progressed. */
  async hiringDecision(organisationId: string, id: string, decision: "selected" | "hold" | "not_progressed", note: string) {
    const { application } = await send<{ application: BcmsApplication }>("POST", `/applications/${id}/hiring-decision`, { decision, note: note.trim() });
    putLiveRecord("applications", applicationFromBcms(application, organisationId));
  },
  /** Changes the candidate's outcome, with the Hiring Manager's reason. The application's stage stays. */
  async hiringOverride(organisationId: string, id: string, to: "qualified" | "not_progressed", reason: string) {
    const { application } = await send<{ application: BcmsApplication }>("POST", `/applications/${id}/hiring-override`, { to, reason: reason.trim() });
    putLiveRecord("applications", applicationFromBcms(application, organisationId));
  },
  /** Keeps the CV analysis in BCMS (the latest one is kept). */
  async saveCvAnalysis(organisationId: string, id: string, result: CvAnalysis, roleTitle: string) {
    const { application } = await send<{ application: BcmsApplication }>("PUT", `/applications/${id}/cv-analysis`, { result, roleTitle });
    putLiveRecord("applications", applicationFromBcms(application, organisationId));
  },
  /**
   * Marks one written answer 0-5 against its rubric. Once every answered written question is marked,
   * BCMS works out the assessment's score and sets it on the application.
   */
  async markWritten(organisationId: string, id: string, attemptId: string, questionId: string, score: number, comment: string) {
    const { application } = await send<{ application: BcmsApplication }>("PUT", `/applications/${id}/assessments/${attemptId}/written/${questionId}`, {
      score,
      comment: comment.trim(),
    });
    putLiveRecord("applications", applicationFromBcms(application, organisationId));
  },
  /** Marks one written interview answer 0-5; BCMS scores the interview once every answer is marked. */
  async markInterviewAnswer(organisationId: string, id: string, interviewId: string, questionId: string, score: number, comment: string) {
    const { application } = await send<{ application: BcmsApplication }>("PUT", `/applications/${id}/interviews/${interviewId}/answers/${questionId}`, {
      score,
      comment: comment.trim(),
    });
    putLiveRecord("applications", applicationFromBcms(application, organisationId));
  },
  /** Lets the candidate answer the interview without the camera the vacancy requires. */
  async waiveInterviewCamera(organisationId: string, id: string, interviewId: string, reason: string) {
    if (!reason.trim()) throw new RecruitmentError("Give a reason.");
    const { application } = await send<{ application: BcmsApplication }>("POST", `/applications/${id}/interviews/${interviewId}/camera-waiver`, {
      reason: reason.trim(),
    });
    putLiveRecord("applications", applicationFromBcms(application, organisationId));
  },
  /** Records that the CV's text could not be read properly; flagging again replaces the note. */
  async flagCvIssue(organisationId: string, id: string, note: string) {
    if (!note.trim()) throw new RecruitmentError("Describe the problem with the CV text.");
    const { application } = await send<{ application: BcmsApplication }>("PUT", `/applications/${id}/cv-issue`, { note: note.trim() });
    putLiveRecord("applications", applicationFromBcms(application, organisationId));
  },
  /** Clears the CV reading flag once the problem is resolved. */
  async clearCvIssue(organisationId: string, id: string) {
    const { application } = await send<{ application: BcmsApplication }>("DELETE", `/applications/${id}/cv-issue`);
    putLiveRecord("applications", applicationFromBcms(application, organisationId));
  },
  /** Sends a below-pass-mark candidate to the Hiring Manager for human review. */
  async refer(organisationId: string, id: string, reason: string) {
    const { application } = await send<{ application: BcmsApplication }>("POST", `/applications/${id}/refer`, { reason: reason.trim() });
    putLiveRecord("applications", applicationFromBcms(application, organisationId));
  },
  /** Emails the candidate a new link to an assessment they have not submitted; the old link stops working. */
  async resendAssessment(organisationId: string, id: string, attemptId: string) {
    const { application } = await send<{ application: BcmsApplication }>("POST", `/applications/${id}/assessments/${attemptId}/resend`, {});
    putLiveRecord("applications", applicationFromBcms(application, organisationId));
  },
  /** Extra minutes before or during the attempt (at most 120 in total). */
  async giveExtraTime(organisationId: string, id: string, attemptId: string, minutes: number, reason: string) {
    if (!Number.isInteger(minutes) || minutes < 1) throw new RecruitmentError("Enter the extra minutes as a whole number.");
    const { application } = await send<{ application: BcmsApplication }>("POST", `/applications/${id}/assessments/${attemptId}/extra-time`, {
      minutes,
      reason: reason.trim(),
    });
    putLiveRecord("applications", applicationFromBcms(application, organisationId));
  },
  /** Lets the candidate continue without the camera the vacancy requires. */
  async waiveCamera(organisationId: string, id: string, attemptId: string, reason: string) {
    const { application } = await send<{ application: BcmsApplication }>("POST", `/applications/${id}/assessments/${attemptId}/camera-waiver`, {
      reason: reason.trim(),
    });
    putLiveRecord("applications", applicationFromBcms(application, organisationId));
  },
  /** Emails the candidate a link to the vacancy's assessment. */
  async inviteToAssessment(organisationId: string, id: string) {
    const { application } = await send<{ application: BcmsApplication }>("POST", `/applications/${id}/assessment-invite`, {});
    putLiveRecord("applications", applicationFromBcms(application, organisationId));
  },
  /**
   * Emails the candidate a link to a written interview with the questions of the vacancy's interview
   * question set. BCMS moves the application to Interview. Sending again gives a new link with the same
   * questions; earlier links keep working until they expire.
   */
  async inviteToInterview(organisationId: string, id: string, questionSetId: string) {
    const questions = await interviewQuestions(questionSetId);
    const { application } = await send<{ application: BcmsApplication }>("POST", `/applications/${id}/interview-invite`, { questions });
    putLiveRecord("applications", applicationFromBcms(application, organisationId));
  },
  async downloadCv(application: Application) {
    const problem = await bcmsDownload(`/applications/${application.id}/cv`, application.cv.fileName || `${application.reference}-cv`);
    if (problem) throw new RecruitmentError(problem);
  },

  /** Adds a CV the person agreed to, with the file. BCMS emails them a link to remove it. */
  async addCv(organisationId: string, input: CvBankInput, file: File | null) {
    const form = new FormData();
    form.set("fullName", input.fullName.trim());
    form.set("email", input.email.trim());
    if (input.phone.trim()) form.set("phone", input.phone.trim());
    const notes = [input.headline.trim(), input.location.trim(), input.consentNote.trim() && `Agreed: ${input.consentNote.trim()}`].filter(Boolean);
    form.set("notes", notes.join("\n"));
    form.set("consentConfirmed", "true");
    if (file) form.set("cv", file);
    const { entry } = await send<{ entry: BcmsCvEntry }>("POST", "/cv-bank", form);
    putLiveRecord("cvBank", cvEntryFromBcms(entry, organisationId));
    return entry.id;
  },
  /** Changes the phone number, skills or notes of a CV bank entry. */
  async updateCv(organisationId: string, id: string, changes: { phone?: string | null; skills?: string[]; notes?: string }) {
    const { entry } = await send<{ entry: BcmsCvEntry }>("PATCH", `/cv-bank/${id}`, changes);
    putLiveRecord("cvBank", cvEntryFromBcms(entry, organisationId));
  },
  async removeCv(id: string) {
    await send<null>("DELETE", `/cv-bank/${id}`);
    dropLiveRecord("cvBank", id);
  },
  /** Keeps a CV bank entry's fit check against one vacancy (the latest per vacancy is kept). */
  async saveFitCheck(organisationId: string, id: string, vacancyId: string, result: CvAnalysis, roleTitle: string) {
    const { entry } = await send<{ entry: BcmsCvEntry }>("PUT", `/cv-bank/${id}/fit-checks/${vacancyId}`, { result, roleTitle });
    putLiveRecord("cvBank", cvEntryFromBcms(entry, organisationId));
  },
  /** Emails the person a link to an open vacancy. */
  async inviteToApply(organisationId: string, id: string, vacancyId: string) {
    const { entry } = await send<{ entry: BcmsCvEntry }>("POST", `/cv-bank/${id}/invite`, { vacancyId });
    putLiveRecord("cvBank", cvEntryFromBcms(entry, organisationId));
  },
  async downloadBankCv(entry: CvBankEntry) {
    const problem = await bcmsDownload(`/cv-bank/${entry.id}/cv`, entry.cv.fileName || `${entry.fullName}-cv`);
    if (problem) throw new RecruitmentError(problem);
  },
};
