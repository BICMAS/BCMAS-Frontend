/**
 * Employee capability assessment model (BCMS Employee Capability Assessment Developer Guide):
 * self-assessment, AI Avatar interview, supporting evidence, BCMS recommendation, line manager
 * verification. Required, BCMS-recommended and manager-verified levels are kept separately.
 */

export type CycleStatus = "scheduled" | "active" | "completed";

export type Calibration = { by: string; at: string; note: string };

export type CapabilityCycle = {
  id: string;
  organisationId: string;
  name: string;
  /** ORGANISATION_SCOPE or a department name. */
  scope: string;
  year: number;
  cyclesPerYear: 1 | 2 | 3 | 4;
  /** Position in the year, from 1. */
  number: number;
  period: string;
  /** e.g. "December 2026" (from the timetable). */
  verificationDeadline: string;
  status: CycleStatus;
  /** Exact dates, confirmed when the cycle is activated (YYYY-MM-DD). */
  startsOn: string | null;
  endsOn: string | null;
  verifyBy: string | null;
  createdBy: string;
  calibration: Calibration | null;
  /** People left out when the cycle was activated, with the reason. */
  excluded: Array<{ name: string; reason: string }>;
  /** Planned AI Avatar interview length in minutes (10–20, default 15). */
  interviewMinutes?: number;
  /** Self-ratings at or above this level need evidence (or an explanation) to submit; null = never. */
  evidenceRequiredFrom?: number | null;
};

/**
 * "work": work outputs, projects, reports, presentations, performance records.
 * "certificate": shows learning, not by itself workplace proficiency.
 * "explanation": the alternative route when no document is available (no files).
 */
export type EvidenceKind = "work" | "certificate" | "explanation";

export const EVIDENCE_KIND_LABEL: Record<EvidenceKind, string> = {
  work: "Work example",
  certificate: "Certificate",
  explanation: "Explanation (no document)",
};

export type CapabilityEvidence = {
  id: string;
  title: string;
  fileNames: string[];
  /** Short description of what it shows. */
  notes: string;
  /** When the work was done (YYYY-MM-DD). */
  workDate: string;
  /** Submission date. */
  addedAt: string;
  /** Missing on older evidence: a work example. */
  kind?: EvidenceKind;
  /** Every skill this item supports (the same item is listed under each). */
  skillIds?: string[];
};

export type VerificationDecision = "verified" | "more_evidence" | "not_verified";

export type Verification = {
  decision: VerificationDecision;
  /** The verified level; null while more evidence is needed. 0 = no level evidenced. */
  level: number | null;
  feedback: string;
  /** Decided after the cycle's verification deadline (flagged, not refused). */
  late: boolean;
  by: string;
  byUserId: string;
  at: string;
  /** The BCMS recommendation when the decision was made, preserved for audit. Null when there was none. */
  recommendation?: { level: number | null; generatedAt: string } | null;
  /** Why the manager's level differs from the BCMS recommendation. */
  adjustmentReason?: string | null;
  /** Not verified: what happens next. */
  nextAction?: string | null;
};

export type Disagreement = {
  reason: string;
  at: string;
  /** Chosen by the HR Admin; never the original reviewer. */
  reviewer: { userId: string; name: string } | null;
  outcome: { changed: boolean; by: string; at: string } | null;
};

export type AssessmentItem = {
  skillId: string;
  name: string;
  category: "technical" | "behavioural";
  required: number;
  /** Safety or compliance skill: any gap is critical. */
  essential: boolean;
  self: number | null;
  /** Written answer in the self-assessment: knowledge, practical application and experience. */
  written?: string;
  evidence: CapabilityEvidence[];
  /** BCMS recommendation from the self-assessment, interview and evidence. Pending until verified. */
  recommendation?: Recommendation | null;
  /** Current decision. Earlier decisions stay in the events. */
  verification: Verification | null;
  disagreement: Disagreement | null;
};

export type CapabilityEvent = { at: string; actor: string; action: string; detail: string };

/* ── AI Avatar interview and BCMS recommendation ──────────────────────── */

/** One question from the avatar, mapped to a skill, and the employee's answer. */
export type InterviewTurn = {
  skillId: string;
  kind: "core" | "follow_up";
  question: string;
  answer: string;
  answeredAt: string | null;
};

export type InterviewEventKind = "consent" | "started" | "resumed" | "voice_unavailable" | "time_up" | "submitted";

export type AvatarInterview = {
  status: "assigned" | "started" | "submitted";
  /** How the employee chose to answer; typing is always available. */
  mode: "voice" | "text" | null;
  consentAt: string | null;
  startedAt: string | null;
  submittedAt: string | null;
  plannedMinutes: number;
  /** Time spent in the session so far (resumable). */
  elapsedSeconds: number;
  /** Approved core questions, plus follow-ups added as the conversation goes. */
  turns: InterviewTurn[];
  /** Wrap-up: anything the employee wants to clarify. */
  closingNote: string;
  /** Session and technical events. */
  events: Array<{ at: string; kind: InterviewEventKind; detail: string }>;
};

export type CriterionJudgement = "met" | "partial" | "not_evidenced";

export type RecommendationSource = "interview" | "written" | "evidence";

/** A quote the recommendation relies on, word for word, and where it came from. */
export type RecommendationReference = { source: RecommendationSource; label: string; quote: string; evidenceId?: string };

/** One rubric criterion: a statement from the skill's description of a level. */
export type CriterionResult = { id: string; level: number; text: string; judgement: CriterionJudgement; reference: RecommendationReference | null };

export type Recommendation = {
  /** Highest level adequately demonstrated; null = not enough information (flagged, never invented). */
  level: number | null;
  rationale: string;
  coverage: Array<{ level: number; percent: number }>;
  criteria: CriterionResult[];
  references: RecommendationReference[];
  strengths: string[];
  notYetDemonstrated: string[];
  /** Evidence sufficiency and ambiguity; not a psychometric score. */
  confidence: "high" | "medium" | "low";
  /** Insufficient, conflicting or missing information, for the manager to look at. */
  flags: string[];
  furtherInformation: string[];
  engine: { model: string; version: string; configVersion: string; rubricVersion: string };
  generatedAt: string;
};

export type CapabilityAssessment = {
  id: string;
  cycleId: string;
  organisationId: string;
  employeeId: string;
  employeeName: string;
  employeeEmail: string;
  department: string;
  roleId: string;
  roleTitle: string;
  profileVersion: string;
  reviewer: { userId: string; name: string };
  items: AssessmentItem[];
  submittedAt: string | null;
  /** Self-assessment extension agreed for this person (YYYY-MM-DD). */
  extension: { until: string; reason: string; by: string; at: string } | null;
  /** When results became final and visible to the employee. */
  releasedAt: string | null;
  adjustments: Array<{ request: string; at: string; response: { text: string; by: string; at: string } | null }>;
  events: CapabilityEvent[];
  /** The AI Avatar interview. Missing on results from before it existed. */
  interview?: AvatarInterview | null;
};

export type AssessmentStage =
  | "not_started"
  | "in_progress"
  | "interview"
  | "awaiting_verification"
  | "more_evidence"
  | "reviewed"
  | "released";

export const STAGE_LABEL: Record<AssessmentStage, string> = {
  not_started: "Not started",
  in_progress: "Self-assessment in progress",
  interview: "AI interview to complete",
  awaiting_verification: "Awaiting verification",
  more_evidence: "More evidence requested",
  reviewed: "Reviewed – awaiting release",
  released: "Results released",
};

export const DECISION_LABEL: Record<VerificationDecision, string> = {
  verified: "Verified – Requirements Met",
  more_evidence: "Additional Evidence Required",
  not_verified: "Not Verified – Requirements Not Met",
};

export type GapPriority = "met" | "moderate" | "critical" | "not_verified";

export const PRIORITY_LABEL: Record<GapPriority, string> = {
  met: "Met",
  moderate: "Moderate gap",
  critical: "Critical gap",
  not_verified: "Not verified",
};
