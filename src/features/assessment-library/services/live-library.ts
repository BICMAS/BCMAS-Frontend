import { bcmsGet, bcmsSend, type BcmsReply } from "@/lib/bcms-client";
import { LEVEL_NAMES } from "@/lib/bcms-client/levels";
import type { JobRoleDetail, JobRoleSummary } from "@/lib/bcms-client/types";

import type {
  AssessmentType,
  Difficulty,
  ItemOrigin,
  ItemReview,
  OrgAssessment,
  ProficiencyLevel,
  ResponseType,
  RubricLevel,
  TemplateContent,
  TemplateItem,
  TemplateVersion,
  VersionEvent,
  VersionStatus,
} from "../types";
import type { RoleCompetency } from "./ai-builder";
import { dropLiveAssessment, putLiveAssessment, showLiveLibrary, type MasterChoice } from "./org-library";
import { LibraryError } from "./versioning";

/**
 * The organisation assessment library from BCMS (`/org-assessments`) in the shapes the library
 * screens use, and the commands that change it there.
 *
 * BCMS keeps one record per assessment (draft → awaiting approval → approved → retired, or
 * returned). Each approval saves a numbered version; `revise` takes an approved assessment back to
 * draft, and the latest approved version stays in use until the revision is approved. So the
 * record is the open version (v1 before the first approval, the next number while revising) and
 * the saved versions are the ones before it. Approvers decide on each question while it is in
 * review. Discarding a revision puts back the latest approved version. BCMS does not say who
 * submitted an assessment, so BCMS decides who may withdraw or approve it: only the submitter (or
 * the organisation admin) may withdraw it, and approving needs `recruitment.approve` and is refused
 * to the submitter unless they are the organisation admin.
 */

export type BcmsQuestion = {
  id: string;
  number: number;
  title: string;
  text: string;
  responseType: string;
  competency: string;
  difficulty: string;
  rubric: string;
  options: Array<{ id: string; text: string; isCorrect: boolean }>;
  /** The approver's decision on this question in the current review (null: not reviewed). */
  review?: { decision: ItemReview["decision"]; comment: string | null; reviewer: { id: string | null; name: string | null } | null; at: string } | null;
  /** Where the question came from (an AI draft or a master template); null when written by a person here. */
  origin?: ItemOrigin | null;
};

export type BcmsOrgAssessment = {
  id: string;
  name: string;
  purpose: string;
  assessmentType: string;
  roleFamily: string;
  targetProficiency: string;
  durationMinutes: number;
  competencies: string[];
  passMark: number | null;
  status: string;
  returnNote: string | null;
  sourceTemplateId: string | null;
  submittedAt: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
  questionCount: number;
  /** The latest approved version (0: never approved). */
  version?: number;
  /** An approved assessment taken back to draft; the latest approved version stays in use. */
  revising?: boolean;
  /** The job roles the assessment is for. */
  jobRoles?: Array<{ id: string; title: string }>;
  /** Only in the detail. */
  questions?: BcmsQuestion[];
};

/** One approved version as BCMS saved it. */
export type BcmsVersion = {
  version: number;
  current: boolean;
  name: string;
  purpose: string;
  assessmentType: string;
  roleFamily: string;
  targetProficiency: string;
  durationMinutes: number;
  competencies: string[];
  passMark: number | null;
  questions: BcmsQuestion[];
  approvedBy: { id: string | null; name: string | null } | null;
  approvedAt: string;
};

export type BcmsMasterTemplate = {
  id: string;
  name: string;
  purpose: string;
  assessmentType: string;
  roleFamily: string;
  roleFamilyLabel: string;
  targetProficiency: string;
  durationMinutes: number;
  competencies: string[];
  questionCount: number;
  /** Only when one template is read: its questions with answer keys and marking guides. */
  questions?: BcmsQuestion[];
};

/* ── codes ─────────────────────────────────────────────────────────────── */

// BCMS's codes are the app's in upper case, except these.
const RESPONSE_FROM_BCMS: Record<string, ResponseType> = {
  SITUATIONAL_JUDGEMENT: "sjt",
  MULTIPLE_CHOICE: "single_choice",
  TRUE_FALSE: "true_false",
  WRITTEN: "case_response",
};
const RESPONSE_TO_BCMS: Partial<Record<ResponseType, string>> = {
  sjt: "SITUATIONAL_JUDGEMENT",
  single_choice: "MULTIPLE_CHOICE",
  true_false: "TRUE_FALSE",
  case_response: "WRITTEN",
};
const DIFFICULTY_FROM_BCMS: Record<string, Difficulty> = { BASIC: "foundational", INTERMEDIATE: "intermediate", ADVANCED: "advanced" };
const DIFFICULTY_TO_BCMS: Record<Difficulty, string> = { foundational: "BASIC", intermediate: "INTERMEDIATE", advanced: "ADVANCED" };

const words = (code: string) =>
  code
    .toLowerCase()
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
/** "CUSTOMER_SERVICE" ↔ "Customer Service"; "PROFICIENT" ↔ "Proficient". */
const labelOf = (code: string) => words(code);
const codeOf = (label: string) => label.trim().toUpperCase().replace(/\s+/g, "_");

const VERSION_STATUS: Record<string, VersionStatus> = {
  draft: "draft",
  returned: "draft",
  awaiting_approval: "in_review",
  approved: "published",
  retired: "retired",
};

/** The app's id for a question ("q1"), and BCMS's id for each, per assessment. */
const questionIds = new Map<string, Map<string, string>>();
const itemId = (q: BcmsQuestion) => `q${q.number}`;

/**
 * A written question's marking guide: BCMS keeps it as text, the app as scored levels. The levels
 * are sent one per line ("3: Gives a clear plan…") and read back the same way; a guide written
 * some other way shows as a single level.
 */
export function rubricToBcms(levels: RubricLevel[]) {
  return levels
    .filter((l) => l.descriptor.trim())
    .map((l) => `${l.score}: ${l.descriptor.trim()}`)
    .join("\n");
}

export function rubricFromBcms(text: string): RubricLevel[] {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const levels = lines.map((line) => /^(\d+)\s*[:.\-–]\s*(.+)$/.exec(line));
  if (levels.length && levels.every(Boolean)) return levels.map((m) => ({ score: Number(m![1]), descriptor: m![2]! }));
  return text.trim() ? [{ score: 5, descriptor: text.trim() }] : [];
}

function itemFromBcms(q: BcmsQuestion): TemplateItem {
  const responseType = RESPONSE_FROM_BCMS[q.responseType] ?? "single_choice";
  if (responseType === "case_response") {
    const rubric = rubricFromBcms(q.rubric ?? "");
    return {
      id: itemId(q),
      title: q.title,
      text: q.text,
      responseType,
      options: [],
      competency: q.competency,
      difficulty: DIFFICULTY_FROM_BCMS[q.difficulty] ?? "intermediate",
      scoring: { points: Math.max(1, ...rubric.map((l) => l.score)), rubric },
      ...(q.origin ? { origin: q.origin } : {}),
    };
  }
  return {
    id: itemId(q),
    title: q.title,
    text: q.text,
    responseType,
    options: q.options.map((o) => ({ id: o.id, text: o.text })),
    competency: q.competency,
    difficulty: DIFFICULTY_FROM_BCMS[q.difficulty] ?? "intermediate",
    scoring: { points: 1, correctOptionId: q.options.find((o) => o.isCorrect)?.id },
    ...(q.origin ? { origin: q.origin } : {}),
  };
}

function reviewsFrom(questions: BcmsQuestion[]): Record<string, ItemReview> | undefined {
  const reviews = questions.filter((q) => q.review);
  if (!reviews.length) return undefined;
  return Object.fromEntries(
    reviews.map((q) => [
      itemId(q),
      { decision: q.review!.decision, ...(q.review!.comment ? { comment: q.review!.comment } : {}), reviewer: q.review!.reviewer?.name ?? "", at: q.review!.at },
    ]),
  );
}

function contentFrom(a: { name: string; purpose: string; assessmentType: string; roleFamily: string; targetProficiency: string; competencies: string[]; durationMinutes: number }) {
  return {
    name: a.name,
    purpose: a.purpose,
    assessmentType: a.assessmentType.toLowerCase() as AssessmentType,
    roleFamily: labelOf(a.roleFamily),
    targetProficiency: labelOf(a.targetProficiency) as ProficiencyLevel,
    competencies: a.competencies,
    durationMinutes: a.durationMinutes,
  };
}

/** Approved versions already read from BCMS, by assessment; a saved version never changes. */
const savedVersions = new Map<string, Map<number, BcmsVersion>>();

/** A saved version: in full once read, else just its number until the assessment is opened. */
function savedVersion(a: BcmsOrgAssessment, number: number, status: VersionStatus): TemplateVersion {
  const saved = savedVersions.get(a.id)?.get(number);
  return {
    ...contentFrom(saved ?? a),
    items: (saved?.questions ?? []).map(itemFromBcms),
    version: String(number),
    status,
    createdBy: "",
    createdAt: saved?.approvedAt ?? a.createdAt,
    reviewedBy: saved?.approvedBy?.name ?? undefined,
    publishedAt: saved?.approvedAt,
    history: saved ? [{ id: `${a.id}-v${number}`, action: "Approved and published", actor: saved.approvedBy?.name ?? "", at: saved.approvedAt }] : [],
  };
}

export function assessmentFromBcms(a: BcmsOrgAssessment, organisationId: string, masters: MasterChoice[]): OrgAssessment {
  const status = VERSION_STATUS[a.status] ?? "draft";
  const approved = a.version ?? 0;
  const revising = a.revising ?? (approved > 0 && status !== "published" && status !== "retired");
  const history: VersionEvent[] = [];
  const event = (action: VersionEvent["action"], at: string | null, note?: string) => {
    if (at) history.push({ id: `${a.id}-${action}`, action, actor: "", at, ...(note ? { note } : {}) });
  };
  if (revising) event("Created", a.updatedAt, `Revision of v${approved}`);
  else event("Created", a.createdAt, a.sourceTemplateId ? "Copied from a BCMS master" : "Created by the organisation");
  event("Submitted for review", a.submittedAt);
  if (a.decidedAt && (a.status === "returned" || !revising)) {
    event(a.status === "returned" ? "Returned for changes" : "Approved and published", a.decidedAt, a.returnNote ?? undefined);
  }
  if (a.status === "retired") event("Retired", a.updatedAt);

  if (a.questions) questionIds.set(a.id, new Map(a.questions.map((q) => [itemId(q), q.id])));
  const master = a.sourceTemplateId ? masters.find((m) => m.templateId === a.sourceTemplateId) : null;
  // The record itself: the open revision (next number), else the latest approved version (or v1).
  const record: TemplateVersion = {
    ...contentFrom(a),
    items: (a.questions ?? []).map(itemFromBcms),
    version: String(revising ? approved + 1 : Math.max(approved, 1)),
    status,
    createdBy: "",
    createdAt: revising ? a.updatedAt : a.createdAt,
    submittedBy: a.submittedAt ? "" : undefined,
    publishedAt: status === "published" ? (a.decidedAt ?? undefined) : undefined,
    history,
    ...(a.questions && status === "in_review" ? { itemReviews: reviewsFrom(a.questions) } : {}),
  };
  // The versions approved before it, oldest first; while revising, the latest is still in use.
  const earlier = Array.from({ length: revising ? approved : Math.max(approved - 1, 0) }, (_, i) => i + 1).map((n) =>
    savedVersion(a, n, revising && n === approved ? "published" : "superseded"),
  );
  return {
    id: a.id,
    organisationId,
    source: a.sourceTemplateId ? { templateId: a.sourceTemplateId, templateName: master?.version.name ?? "BCMS master", version: "" } : null,
    linkedRole: a.jobRoles?.length ? a.jobRoles.map((r) => r.title).join(", ") : null,
    versions: [...earlier, record],
    ...(a.questions ? {} : { questionCount: a.questionCount }),
  };
}

export function masterFromBcms(t: BcmsMasterTemplate): MasterChoice {
  return {
    templateId: t.id,
    itemCount: t.questionCount,
    version: {
      ...contentFrom(t),
      roleFamily: t.roleFamilyLabel || labelOf(t.roleFamily),
      items: [],
      version: "",
      status: "published",
      createdBy: "",
      createdAt: "",
      history: [],
    },
  };
}

/* ── loading ───────────────────────────────────────────────────────────── */

async function read<T>(path: string): Promise<T> {
  const reply = await bcmsGet<T>(path);
  if (!reply.ok) throw reply;
  return reply.data;
}

let masters: MasterChoice[] = [];
let organisation = "";
/** BCMS's limit on an assessment's competencies. */
const MAX_COMPETENCIES = 20;
/** BCMS's job roles an assessment can be linked to, by title. */
let jobRoles = new Map<string, string>();

/** BCMS's approved or published job roles, which the AI Assessment Builder builds against. */
let profiledRoles: Array<{ id: string; title: string; departmentName: string }> = [];

/** The job roles an assessment can be linked to (titles), from BCMS. */
export function liveJobRoleTitles() {
  return [...jobRoles.keys()].sort((a, b) => a.localeCompare(b));
}

/** The job roles with an approved or published skills profile, for the AI Assessment Builder. */
export function liveProfiledRoles() {
  return profiledRoles;
}

/** A job role's approved skills from BCMS, as the competencies the AI Assessment Builder covers. */
export async function liveRoleCompetencies(roleId: string): Promise<RoleCompetency[]> {
  const { jobRole } = await read<{ jobRole: JobRoleDetail }>(`/job-roles/${roleId}`);
  return jobRole.skills
    .filter((s) => s.isApproved !== false)
    .map((s) =>
      s.category === "behavioural"
        ? { name: s.name, level: "—", category: "behavioural" as const }
        : {
            name: s.name,
            level: s.requiredLevel ? (LEVEL_NAMES[s.requiredLevel] ?? `Level ${s.requiredLevel}`) : "Not set",
            category: "technical" as const,
          },
    );
}

/** Loads the organisation's assessments, the published masters to start from and the job roles. */
export async function loadLiveLibrary(organisationId: string) {
  const [list, templates, roles] = await Promise.all([
    read<{ assessments: BcmsOrgAssessment[] }>("/org-assessments"),
    read<{ templates: BcmsMasterTemplate[] }>("/org-assessments/templates").catch(() => ({ templates: [] })),
    read<{ jobRoles: JobRoleSummary[] }>("/job-roles").catch(() => ({ jobRoles: [] as JobRoleSummary[] })),
  ]);
  masters = templates.templates.map(masterFromBcms);
  savedVersions.clear();
  jobRoles = new Map(roles.jobRoles.filter((r) => r.isActive !== false).map((r) => [r.title, r.id]));
  profiledRoles = roles.jobRoles
    .filter((r) => r.isActive !== false && (r.status === "approved" || r.status === "published"))
    .map((r) => ({ id: r.id, title: r.title, departmentName: r.department?.name ?? "No department" }))
    .sort((a, b) => a.title.localeCompare(b.title));
  organisation = organisationId;
  showLiveLibrary(
    organisationId,
    list.assessments.map((a) => assessmentFromBcms(a, organisationId, masters)),
    masters,
  );
}

/** Reads the approved versions not read yet, so every version can be viewed and compared. */
async function readVersions(a: BcmsOrgAssessment) {
  const saved = savedVersions.get(a.id) ?? new Map<number, BcmsVersion>();
  const missing = Array.from({ length: a.version ?? 0 }, (_, i) => i + 1).filter((n) => !saved.has(n));
  const found = await Promise.all(missing.map((n) => read<{ version: BcmsVersion }>(`/org-assessments/${a.id}/versions/${n}`)));
  for (const { version } of found) saved.set(version.version, version);
  savedVersions.set(a.id, saved);
}

/** Shows an assessment from BCMS with every approved version in full. */
async function show(a: BcmsOrgAssessment, organisationId: string) {
  await readVersions(a);
  putLiveAssessment(assessmentFromBcms(a, organisationId, masters));
}

/** One assessment with its questions and versions, which the list does not have. */
export async function loadLiveAssessment(organisationId: string, id: string) {
  const { assessment } = await read<{ assessment: BcmsOrgAssessment }>(`/org-assessments/${id}`);
  await show(assessment, organisationId);
}

/* ── commands ──────────────────────────────────────────────────────────── */

async function send<T>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  const reply: BcmsReply<T> = await bcmsSend<T>(method, path, body);
  if (!reply.ok) {
    const field = Object.values(reply.fields)[0];
    throw new LibraryError(field ? `${reply.message}: ${field}` : reply.message);
  }
  return reply.data;
}

/** Sends a change that answers with the whole assessment, and shows it. */
async function change(path: string, body?: unknown, method: "POST" | "PATCH" = "POST") {
  const { assessment } = await send<{ assessment: BcmsOrgAssessment }>(method, path, body);
  await show(assessment, organisation).catch(() => putLiveAssessment(assessmentFromBcms(assessment, organisation, masters)));
  return assessment.id;
}

type Settings = Omit<TemplateContent, "items">;

/**
 * The job roles to link, from the linked-role field: a role's title, or several as BCMS gave them
 * ("Sales Lead, Account Manager"). Blank unlinks every role.
 */
function jobRoleIdsOf(linkedRole: string | null) {
  const text = linkedRole?.trim() ?? "";
  if (!text) return [];
  const one = jobRoles.get(text);
  if (one) return [one];
  const titles = text.split(",").map((t) => t.trim()).filter(Boolean);
  const ids = titles.map((t) => jobRoles.get(t));
  if (ids.some((id) => !id)) throw new LibraryError(`"${text}" is not a job role in BCMS. Choose one from the list.`);
  return ids as string[];
}

function settingsBody(s: Settings, linkedRole?: string | null) {
  return {
    name: s.name.trim(),
    purpose: s.purpose.trim(),
    assessmentType: s.assessmentType.toUpperCase(),
    roleFamily: codeOf(s.roleFamily),
    targetProficiency: codeOf(s.targetProficiency),
    durationMinutes: s.durationMinutes,
    competencies: s.competencies,
    ...(linkedRole === undefined ? {} : { jobRoleIds: jobRoleIdsOf(linkedRole) }),
  };
}

function questionBody(item: TemplateItem) {
  const type = RESPONSE_TO_BCMS[item.responseType];
  if (!type) throw new LibraryError("BCMS does not have this response type. Choose another one.");
  const base = {
    title: item.title.trim(),
    text: item.text.trim(),
    responseType: type,
    competency: item.competency,
    difficulty: DIFFICULTY_TO_BCMS[item.difficulty],
  };
  if (type === "WRITTEN") return { ...base, rubric: rubricToBcms(item.scoring.rubric ?? []), options: [] };
  return { ...base, options: item.options.map((o) => ({ text: o.text.trim(), isCorrect: o.id === item.scoring.correctOptionId })) };
}

/** A new question's origin as BCMS takes it; dropped when BCMS could not accept it (no model or date). */
function originBody(origin: ItemOrigin | undefined) {
  if (!origin) return undefined;
  if (origin.kind === "template") return { kind: "template", source: origin.source.trim().slice(0, 300) };
  const at = new Date(origin.generatedAt);
  if (!origin.model.trim() || Number.isNaN(at.getTime())) return undefined;
  return {
    kind: "ai",
    model: origin.model.trim().slice(0, 100),
    promptVersion: origin.promptVersion.trim().slice(0, 50),
    generatedAt: at.toISOString(),
    draftId: origin.draftId.trim().slice(0, 100),
    source: origin.source.trim().slice(0, 1000),
  };
}

/** A new question with where it came from; BCMS keeps the origin through edits and versions. */
const newQuestionBody = (item: TemplateItem) => {
  const origin = originBody(item.origin);
  return { ...questionBody(item), ...(origin ? { origin } : {}) };
};

const bcmsQuestionId = (assessmentId: string, item: string) => questionIds.get(assessmentId)?.get(item) ?? null;

export const liveLibrary = {
  /** A published BCMS master with its questions, answer keys and marking guides, to look at before copying. */
  async previewMaster(templateId: string): Promise<TemplateVersion> {
    const reply = await bcmsGet<{ template: BcmsMasterTemplate }>(`/org-assessments/templates/${templateId}`);
    if (!reply.ok) throw new LibraryError(reply.message);
    const preview = masterFromBcms(reply.data.template);
    return { ...preview.version, items: (reply.data.template.questions ?? []).map(itemFromBcms) };
  },
  /** "Use Template": BCMS copies the master's questions into a new organisation draft. */
  copyFromMaster: (templateId: string, name: string, linkedRole: string | null = null) =>
    change("/org-assessments", { templateId, name: name.trim(), jobRoleIds: jobRoleIdsOf(linkedRole) }),
  create: (settings: Settings, linkedRole: string | null = null) => change("/org-assessments", settingsBody(settings, linkedRole)),
  /** Changes the draft's settings; the linked roles only when they changed. */
  updateDraft: (id: string, settings: Settings, linkedRole?: string | null) => change(`/org-assessments/${id}`, settingsBody(settings, linkedRole), "PATCH"),
  /** Adds the question, or changes it if BCMS already has it. */
  async saveQuestion(id: string, item: TemplateItem) {
    const existing = bcmsQuestionId(id, item.id);
    if (existing) await send("PATCH", `/org-assessments/${id}/questions/${existing}`, questionBody(item));
    else await send("POST", `/org-assessments/${id}/questions`, newQuestionBody(item));
    await loadLiveAssessment(organisation, id);
  },
  async removeQuestion(id: string, item: string) {
    const existing = bcmsQuestionId(id, item);
    if (!existing) throw new LibraryError("That question is not in BCMS. Reload the page and try again.");
    await send<null>("DELETE", `/org-assessments/${id}/questions/${existing}`);
    await loadLiveAssessment(organisation, id);
  },
  /** Moves a question up or down: BCMS takes every question's id in the new order. */
  async moveQuestion(id: string, items: string[], index: number, by: -1 | 1) {
    const ids = items.map((item) => bcmsQuestionId(id, item));
    if (ids.some((q) => !q) || !ids[index + by]) throw new LibraryError("Those questions are not all in BCMS. Reload the page and try again.");
    [ids[index], ids[index + by]] = [ids[index + by]!, ids[index]!];
    await send("PUT", `/org-assessments/${id}/questions/order`, { questionIds: ids });
    await loadLiveAssessment(organisation, id);
  },
  /**
   * Adds the AI Assessment Builder's questions to the draft, in order. BCMS takes only questions for the
   * assessment's own competencies, so any new ones are added to it first, and the role is linked when the
   * assessment has none. Each question keeps its origin (the AI model, prompt version, date and source).
   */
  async addQuestions(id: string, items: TemplateItem[], roleId: string | null) {
    if (!items.length) throw new LibraryError("Choose at least one draft item to save.");
    const bodies = items.map(newQuestionBody);
    const { assessment } = await read<{ assessment: BcmsOrgAssessment }>(`/org-assessments/${id}`);
    const known = new Set(assessment.competencies.map((c) => c.toLowerCase()));
    const added = [...new Set(items.map((i) => i.competency.trim()).filter((c) => c && !known.has(c.toLowerCase())))];
    const competencies = assessment.competencies.length && added.length ? [...assessment.competencies, ...added] : null;
    if (competencies && competencies.length > MAX_COMPETENCIES) {
      throw new LibraryError(
        `An assessment can cover at most ${MAX_COMPETENCIES} competencies; these items would bring it to ${competencies.length}. Leave some out.`,
      );
    }
    const linkRole = roleId && !assessment.jobRoles?.length ? [roleId] : null;
    if (competencies || linkRole) {
      await send("PATCH", `/org-assessments/${id}`, { ...(competencies ? { competencies } : {}), ...(linkRole ? { jobRoleIds: linkRole } : {}) });
    }
    try {
      for (const body of bodies) await send("POST", `/org-assessments/${id}/questions`, body);
    } finally {
      await loadLiveAssessment(organisation, id).catch(() => undefined);
    }
  },
  submit: (id: string) => change(`/org-assessments/${id}/submit`),
  /** The submitter takes it back to draft before anyone decides. */
  withdraw: (id: string) => change(`/org-assessments/${id}/withdraw`),
  /** An approver's decision on one question while the assessment is in review. */
  async reviewQuestion(id: string, item: string, decision: ItemReview["decision"], comment: string) {
    const existing = bcmsQuestionId(id, item);
    if (!existing) throw new LibraryError("That question is not in BCMS. Reload the page and try again.");
    await send("POST", `/org-assessments/${id}/questions/${existing}/review`, { decision, ...(comment.trim() ? { comment: comment.trim() } : {}) });
    await loadLiveAssessment(organisation, id);
  },
  approve: (id: string) => change(`/org-assessments/${id}/approve`),
  returnForChanges: (id: string, note: string) => change(`/org-assessments/${id}/return`, { note: note.trim() }),
  retire: (id: string) => change(`/org-assessments/${id}/retire`),
  /** Takes an approved assessment back to draft as its next version; the approved one stays in use. */
  revise: (id: string) => change(`/org-assessments/${id}/revise`),
  /** Drops a revision in draft or returned: BCMS puts back the latest approved version's settings and questions. */
  discardRevision: (id: string) => change(`/org-assessments/${id}/discard-revision`),
  /** A new draft assessment copied from this one. */
  copy: (id: string) => change(`/org-assessments/${id}/copy`),
  async discard(id: string) {
    await send<null>("DELETE", `/org-assessments/${id}`);
    dropLiveAssessment(id);
  },
};
