import type { RoleRecord } from "@/features/roles/types";
import { bcmsDownload, bcmsGet, bcmsSend, query, type BcmsReply } from "@/lib/bcms-client";
import type { BcmsUser, JobRoleSummary } from "@/lib/bcms-client/types";

import type {
  Application,
  ApplicationStage,
  AssessmentRef,
  CvBankEntry,
  EmploymentType,
  HmDecision,
  Vacancy,
  VacancyEvent,
  VacancyStatus,
} from "../types";
import type { CvBankInput } from "./cv-bank";
import { DEFAULT_CONSENT, putLiveRecord, dropLiveRecord, RecruitmentError, showLiveRecords, type LiveRecruitmentOptions, type VacancyDetails } from "./vacancies";

/**
 * Recruitment records from BCMS (`/vacancies`, `/applications`, `/cv-bank`) in the shapes the
 * recruitment screens use, and the commands that change them there.
 *
 * BCMS's model is simpler than the sample one. Not in BCMS, and so empty or hidden when live:
 * pass-mark approval snapshots beyond the one decision, the AI-avatar interview set, camera policy,
 * consent wording per vacancy, saved CV analyses and fit checks, human review, proposed outcomes
 * and the candidate email log. A vacancy's department is matched to BCMS's departments by name.
 * Closing a vacancy does not keep the reason.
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
  outcome?: "qualified" | "not_progressed" | "pending";
  /** The latest Hiring Manager decision, in the list. */
  hiringDecision?: BcmsHiringDecision | null;
  /** Only in the detail. */
  hiringDecisions?: BcmsHiringDecision[];
  cvFileName?: string | null;
  consentAt?: string | null;
  notes?: Array<{ id: string; text: string; author: { id: string; name: string } | null; createdAt: string }>;
};

export type BcmsHiringDecision = {
  id: string;
  decision: "selected" | "hold" | "not_progressed" | "override";
  note: string;
  override: { from: "qualified" | "not_progressed"; to: "qualified" | "not_progressed" } | null;
  by: { id: string | null; name: string };
  at: string;
};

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
};

type BcmsOrgAssessment = { id: string; name: string; status: string; durationMinutes: number | null; questionCount?: number };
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

/** BCMS keeps one version of an organisation assessment, so every reference is version 1. */
const ASSESSMENT_VERSION = "1";

function assessmentRef(a: { id: string; name: string; durationMinutes: number | null }, itemCount = 0): AssessmentRef {
  return { assessmentId: a.id, version: ASSESSMENT_VERSION, name: a.name, itemCount, durationMinutes: a.durationMinutes ?? 0 };
}

export function vacancyFromBcms(v: BcmsVacancy, organisationId: string): Vacancy {
  const status = VACANCY_STATUS[v.status] ?? "draft";
  const ref = v.assessment ? assessmentRef(v.assessment) : null;
  const decided = v.decidedAt && ["approved", "published", "paused", "closed"].includes(v.status);
  const history: VacancyEvent[] = [];
  const event = (action: VacancyEvent["action"], at: string | null, actor: string, note?: string) => {
    if (at) history.push({ id: `${v.id}-${action}`, action, actor, at, ...(note ? { note } : {}) });
  };
  event("Created", v.createdAt, v.createdBy?.name ?? "");
  event("Sent for approval", v.submittedAt, v.createdBy?.name ?? "");
  if (v.decidedAt) event(v.status === "returned" ? "Returned for changes" : "Approved", v.decidedAt, v.hiringManager?.name ?? "", v.returnNote ?? undefined);
  event("Published", v.publishedAt, v.createdBy?.name ?? "");
  event("Closed", v.closedAt, v.createdBy?.name ?? "");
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
      interview: { enabled: false, threshold: null, questionSet: null },
    },
    camera: "off",
    consentText: DEFAULT_CONSENT,
    hiringManager: v.hiringManager ? { userId: appUserId(v.hiringManager.id), name: v.hiringManager.name } : null,
    owner: v.createdBy?.name ?? "",
    status,
    approvals: decided
      ? [
          {
            version: 1,
            assessment: v.assessment?.passMark ?? null,
            interview: null,
            assessmentRef: ref,
            interviewRef: null,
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

export function applicationFromBcms(a: BcmsApplication, organisationId: string): Application {
  // BCMS's outcome (pass mark, overrides) decides qualified or not progressed; otherwise the status does.
  const stage = a.outcome === "qualified" || a.outcome === "not_progressed" ? a.outcome : stageOf(a);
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
    consentText: "",
    consentAt: a.consentAt ?? a.appliedAt,
    submittedAt: a.appliedAt,
    stage,
    thresholdVersion: 1,
    possibleDuplicateOf: null,
    cvText: null,
    cvAnalysis: null,
    extractionIssue: null,
    notes: (a.notes ?? []).map((n) => ({ id: n.id, text: n.text, author: n.author?.name ?? "BCMS", at: n.createdAt })),
    proposedOutcome: null,
    decisions: decisions.map(decisionFromBcms),
    stageHistory: [{ stage, at: a.updatedAt, actor: "" }],
    bcmsStatus: a.status,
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
    matches: [],
    invitations: [],
    history: [],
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

/** A candidate's notes and CV file name, which only the detail has. */
export async function loadLiveCandidate(organisationId: string, id: string) {
  const reply = await bcmsGet<{ application: BcmsApplication }>(`/applications/${id}`);
  if (reply.ok) putLiveRecord("applications", applicationFromBcms(reply.data.application, organisationId));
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
  close: (organisationId: string, id: string) => vacancyChange(organisationId, `/vacancies/${id}/close`),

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
  /** Emails the candidate a link to the vacancy's assessment. */
  async inviteToAssessment(organisationId: string, id: string) {
    const { application } = await send<{ application: BcmsApplication }>("POST", `/applications/${id}/assessment-invite`, {});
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
