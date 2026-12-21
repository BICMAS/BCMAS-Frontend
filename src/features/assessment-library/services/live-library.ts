import { bcmsGet, bcmsSend, type BcmsReply } from "@/lib/bcms-client";

import type {
  AssessmentType,
  Difficulty,
  OrgAssessment,
  ProficiencyLevel,
  ResponseType,
  TemplateContent,
  TemplateItem,
  TemplateVersion,
  VersionEvent,
  VersionStatus,
} from "../types";
import { dropLiveAssessment, putLiveAssessment, showLiveLibrary, type MasterChoice } from "./org-library";
import { LibraryError } from "./versioning";

/**
 * The organisation assessment library from BCMS (`/org-assessments`) in the shapes the library
 * screens use, and the commands that change it there.
 *
 * BCMS keeps one record per assessment (draft → awaiting approval → approved → retired, or
 * returned), so it shows as a single version. Not in BCMS, and so hidden when live: version
 * history beyond that record, item-by-item review, withdrawing from review, written-response
 * questions, linked roles and the AI Assessment Builder. Approving needs `recruitment.approve`;
 * BCMS refuses anyone approving their own submission unless they are the organisation admin.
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
  /** Only in the detail. */
  questions?: BcmsQuestion[];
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
};

/* ── codes ─────────────────────────────────────────────────────────────── */

// BCMS's codes are the app's in upper case, except these.
const RESPONSE_FROM_BCMS: Record<string, ResponseType> = { SITUATIONAL_JUDGEMENT: "sjt", MULTIPLE_CHOICE: "single_choice", TRUE_FALSE: "true_false" };
const RESPONSE_TO_BCMS: Partial<Record<ResponseType, string>> = { sjt: "SITUATIONAL_JUDGEMENT", single_choice: "MULTIPLE_CHOICE", true_false: "TRUE_FALSE" };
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

function itemFromBcms(q: BcmsQuestion): TemplateItem {
  return {
    id: itemId(q),
    title: q.title,
    text: q.text,
    responseType: RESPONSE_FROM_BCMS[q.responseType] ?? "single_choice",
    options: q.options.map((o) => ({ id: o.id, text: o.text })),
    competency: q.competency,
    difficulty: DIFFICULTY_FROM_BCMS[q.difficulty] ?? "intermediate",
    scoring: { points: 1, correctOptionId: q.options.find((o) => o.isCorrect)?.id },
  };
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

export function assessmentFromBcms(a: BcmsOrgAssessment, organisationId: string, masters: MasterChoice[]): OrgAssessment {
  const status = VERSION_STATUS[a.status] ?? "draft";
  const history: VersionEvent[] = [];
  const event = (action: VersionEvent["action"], at: string | null, note?: string) => {
    if (at) history.push({ id: `${a.id}-${action}`, action, actor: "", at, ...(note ? { note } : {}) });
  };
  event("Created", a.createdAt, a.sourceTemplateId ? "Copied from a BCMS master" : "Created by the organisation");
  event("Submitted for review", a.submittedAt);
  if (a.decidedAt) event(a.status === "returned" ? "Returned for changes" : "Approved and published", a.decidedAt, a.returnNote ?? undefined);
  if (a.status === "retired") event("Retired", a.updatedAt);

  if (a.questions) questionIds.set(a.id, new Map(a.questions.map((q) => [itemId(q), q.id])));
  const master = a.sourceTemplateId ? masters.find((m) => m.templateId === a.sourceTemplateId) : null;
  const version: TemplateVersion = {
    ...contentFrom(a),
    items: (a.questions ?? []).map(itemFromBcms),
    version: "1.0",
    status,
    createdBy: "",
    createdAt: a.createdAt,
    submittedBy: a.submittedAt ? "" : undefined,
    publishedAt: status === "published" ? (a.decidedAt ?? undefined) : undefined,
    history,
  };
  return {
    id: a.id,
    organisationId,
    source: a.sourceTemplateId ? { templateId: a.sourceTemplateId, templateName: master?.version.name ?? "BCMS master", version: "" } : null,
    linkedRole: null,
    versions: [version],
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

/** Loads the organisation's assessments and the published masters to start from. */
export async function loadLiveLibrary(organisationId: string) {
  const [list, templates] = await Promise.all([
    read<{ assessments: BcmsOrgAssessment[] }>("/org-assessments"),
    read<{ templates: BcmsMasterTemplate[] }>("/org-assessments/templates").catch(() => ({ templates: [] })),
  ]);
  masters = templates.templates.map(masterFromBcms);
  organisation = organisationId;
  showLiveLibrary(
    organisationId,
    list.assessments.map((a) => assessmentFromBcms(a, organisationId, masters)),
    masters,
  );
}

/** One assessment with its questions, which the list does not have. */
export async function loadLiveAssessment(organisationId: string, id: string) {
  const { assessment } = await read<{ assessment: BcmsOrgAssessment }>(`/org-assessments/${id}`);
  putLiveAssessment(assessmentFromBcms(assessment, organisationId, masters));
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
  putLiveAssessment(assessmentFromBcms(assessment, organisation, masters));
  return assessment.id;
}

type Settings = Omit<TemplateContent, "items">;

function settingsBody(s: Settings) {
  return {
    name: s.name.trim(),
    purpose: s.purpose.trim(),
    assessmentType: s.assessmentType.toUpperCase(),
    roleFamily: codeOf(s.roleFamily),
    targetProficiency: codeOf(s.targetProficiency),
    durationMinutes: s.durationMinutes,
    competencies: s.competencies,
  };
}

function questionBody(item: TemplateItem) {
  const type = RESPONSE_TO_BCMS[item.responseType];
  if (!type) throw new LibraryError("BCMS has no written-response questions. Choose another response type.");
  return {
    title: item.title.trim(),
    text: item.text.trim(),
    responseType: type,
    competency: item.competency,
    difficulty: DIFFICULTY_TO_BCMS[item.difficulty],
    options: item.options.map((o) => ({ text: o.text.trim(), isCorrect: o.id === item.scoring.correctOptionId })),
  };
}

const bcmsQuestionId = (assessmentId: string, item: string) => questionIds.get(assessmentId)?.get(item) ?? null;

export const liveLibrary = {
  /** "Use Template": BCMS copies the master's questions into a new organisation draft. */
  copyFromMaster: (templateId: string, name: string) => change("/org-assessments", { templateId, name: name.trim() }),
  create: (settings: Settings) => change("/org-assessments", settingsBody(settings)),
  updateDraft: (id: string, settings: Settings) => change(`/org-assessments/${id}`, settingsBody(settings), "PATCH"),
  /** Adds the question, or changes it if BCMS already has it. */
  async saveQuestion(id: string, item: TemplateItem) {
    const existing = bcmsQuestionId(id, item.id);
    if (existing) await send("PATCH", `/org-assessments/${id}/questions/${existing}`, questionBody(item));
    else await send("POST", `/org-assessments/${id}/questions`, questionBody(item));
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
  submit: (id: string) => change(`/org-assessments/${id}/submit`),
  approve: (id: string) => change(`/org-assessments/${id}/approve`),
  returnForChanges: (id: string, note: string) => change(`/org-assessments/${id}/return`, { note: note.trim() }),
  retire: (id: string) => change(`/org-assessments/${id}/retire`),
  /** BCMS changes an approved assessment through a draft copy; the approved one stays in use. */
  copy: (id: string) => change(`/org-assessments/${id}/copy`),
  async discard(id: string) {
    await send<null>("DELETE", `/org-assessments/${id}`);
    dropLiveAssessment(id);
  },
};
