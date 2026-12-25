/** What the BCMS backend sends, for the screens that read it through /api/bcms/v1. Dates are ISO strings. */

export type Person = { id: string; name: string };
export type Named = { id: string; name: string };

/* ── accounts ── */
export type BcmsUser = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  isActive: boolean;
  lastLoginAt: string | null;
  status: "active" | "invited";
  role: { id: string; name: string; isSystem: boolean } | null;
};
export type AccessRole = { id: string; name: string; description: string | null; permissions: string[]; isSystem: boolean; userCount: number };

/* ── job roles and skills profiles ── */
export type SkillCategory = "technical" | "behavioural" | "knowledge";
export type ProfileStatus = "not_profiled" | "draft" | "awaiting_review" | "changes_requested" | "approved" | "published";
export type SkillLevel = { level: number; label: string; description: string };
export type ProfileSkill = {
  id: string;
  name: string;
  category: SkillCategory;
  description: string | null;
  requiredLevel: number | null;
  weight: number | null;
  source: string | null;
  isApproved: boolean;
};
export type JobRoleSummary = { id: string; title: string; status: ProfileStatus; isActive: boolean; department: Named | null };
export type JobRoleDetail = JobRoleSummary & {
  overview: string | null;
  jobDescription: string | null;
  useInternalFramework: boolean;
  useIndustryStandards: boolean;
  profileGeneratedAt: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  employeeCount: number;
  skills: ProfileSkill[];
};

/* ── employees ── */
export type MappingStatus = "aligned" | "pending" | "unmapped" | "exception";
export type Employee = {
  id: string;
  employeeCode: string;
  fullName: string;
  email: string;
  mappingStatus: MappingStatus;
  location: string | null;
  startDate: string | null;
  removalReason: string | null;
  lastWorkingDay: string | null;
  department: Named | null;
  jobRole: { id: string; title: string; status: ProfileStatus; isActive: boolean } | null;
  manager: { id: string; fullName: string; employeeCode: string } | null;
  user: { id: string; email: string; isActive: boolean } | null;
  status: "current" | "removed";
  directReportCount: number;
};
export type EmployeeList = {
  employees: Employee[];
  total: number;
  page: number;
  pageSize: number;
  summary: { current: number; aligned: number; pending: number; unmapped: number; exception: number };
};
export type EmployeeInput = {
  employeeCode: string;
  fullName: string;
  email: string;
  departmentId: string | null;
  jobRoleId: string | null;
  managerId: string | null;
  location: string | null;
  startDate: string | null;
};
export type ImportRow = Record<"employeeCode" | "fullName" | "email" | "department" | "jobRole" | "manager" | "location" | "startDate", string>;
export type ImportError = { row: number; field: string; message: string };
export type ImportResult = { valid: boolean; rows: number; errors: ImportError[]; created?: number };
export type ChangeKind = "new_employee" | "import" | "mapping" | "removal";
export type EmployeeChange = {
  id: string;
  kind: ChangeKind;
  status: "pending" | "approved" | "rejected" | "cancelled";
  payload: Record<string, unknown> | null;
  summary: string;
  submittedBy: Person | null;
  submittedAt: string;
  decidedBy: Person | null;
  decidedAt: string | null;
  decisionNote: string | null;
  employee: { id: string; fullName: string; employeeCode: string } | null;
  canDecide: boolean;
  blocker: string | null;
  canCancel: boolean;
};

/* ── manager hub and capabilities ── */
export type Capability = {
  skillKey: string;
  name: string;
  category: SkillCategory;
  requiredLevel: number | null;
  selfAssessedLevel: number | null;
  selfAssessedAt: string | null;
  verifiedLevel: number | null;
  verifiedAt: string | null;
  status: "not_assessed" | "pending_verification" | "verified";
  gap: number | null;
};
export type CapabilitySummary = {
  skillsRequired: number;
  skillsVerified: number;
  pendingVerification: number;
  notAssessed: number;
  lastSubmittedAt: string | null;
  score: number | null;
};
export type TeamMember = {
  id: string;
  employeeCode: string;
  fullName: string;
  email: string;
  mappingStatus: MappingStatus;
  jobRole: { id: string; title: string } | null;
  department: Named | null;
  summary: CapabilitySummary;
};
export type MemberCapabilities = TeamMember & { skills: Capability[]; manager?: { fullName: string } | null };
export type SkillGap = {
  skillKey: string;
  name: string;
  category: SkillCategory;
  averageGap: number;
  employeesAffected: number;
  employeesAssessed: number;
  priority: "critical" | "moderate" | "minor";
};
export type TeamOverview = {
  team: { managerName: string; name: string | null; department: string | Named | null };
  cards: {
    teamSize: number;
    averageCapabilityScore: { percent: number | null; employeesWithResults: number };
    pendingVerification: number;
    /** value is null when no report has two released assessments to compare. */
    skillsImproved: { value: number | null; available: boolean; employeesCompared?: number };
  };
  /** The Manager Action Centre. pending is null when the action is not available. */
  actions?: { key: string; label: string; pending: number | null; available: boolean; employeeIds?: string[] }[];
  skillGaps: { total: number; items: SkillGap[] };
  pendingVerification: { count: number; employees: { employeeId: string; fullName: string; jobRole: string | { title: string } | null; skillsToDecide: number; submittedAt: string | null }[] };
};

/* ── assessments ── */
export type Cycle = {
  id: string;
  name: string;
  year: number;
  cyclesPerYear: number;
  number: number;
  period: string;
  status: "scheduled" | "active" | "completed";
  interviewMinutes: number | null;
  evidenceRequiredFrom: number | null;
  excluded: { employeeId: string; name: string; reason: string }[] | null;
  activatedAt: string | null;
  closedAt: string | null;
  scope: string | { departmentId: string; name: string };
  verificationDeadline: string | null;
  startsOn: string | null;
  endsOn: string | null;
  verifyBy: string | null;
  assessmentCount: number;
  calibration: { note: string; at: string } | null;
};
export type AssessmentStatus = "not_started" | "in_progress" | "submitted" | "released";
export type AssessmentSummary = {
  id: string;
  status: AssessmentStatus;
  cycle: { id: string; name: string; period: string; status: string; endsOn: string | null };
  employee: { id: string; name: string; department: string | null; jobRoleTitle: string };
  reviewer: Person | null;
  submittedAt: string | null;
  releasedAt: string | null;
  counts: { skills: number; selfRated: number; decided: number; evidence: number };
};
export type DecisionKind = "verified" | "more_evidence" | "not_verified";
export type Decision = {
  decision: DecisionKind;
  level?: number | null;
  feedback: string | null;
  adjustmentReason?: string | null;
  nextAction?: string | null;
  secondReview?: boolean;
  by?: Person | null;
  at: string;
};
export type AssessmentItem = {
  id: string;
  skillKey: string;
  name: string;
  category: SkillCategory;
  required: number;
  essential: boolean;
  self: number | null;
  written: string | null;
  recommendation: { level?: number | null; reason?: string | null } | null;
  decision: Decision | null;
  outcome: { result: string; level: number | null; awaitingEvidence?: boolean } | null;
  disagreement: { reason: string; at: string; reviewerUserId: string | null; outcome: string | null; decidedAt: string | null } | null;
  history: Decision[];
  evidenceIds: string[];
};
export type EvidenceFile = { id: string; fileName: string; mimeType: string; sizeBytes: number };
export type Evidence = {
  id: string;
  title: string;
  kind: "work" | "certificate" | "explanation";
  notes: string | null;
  workDate: string | null;
  addedAt: string;
  skillKeys: string[];
  files: EvidenceFile[];
};
export type Assessment = {
  id: string;
  status: AssessmentStatus;
  cycle: {
    id: string;
    name: string;
    period: string;
    status: "scheduled" | "active" | "completed";
    startsOn: string | null;
    endsOn: string | null;
    verifyBy: string | null;
    evidenceRequiredFrom: number | null;
  };
  employee: { id: string; name: string; department: string | null; jobRoleTitle: string };
  reviewer: Person | null;
  deadline: string | null;
  extension: { until: string; reason: string; at: string } | null;
  submittedAt: string | null;
  releasedAt: string | null;
  disagreeUntil: string | null;
  viewer: { isEmployee: boolean; isReviewer: boolean; isSecondReviewer: boolean; canSeeAll: boolean };
  items: AssessmentItem[];
  evidence: Evidence[];
  adjustments: { index: number; request: string; at: string; response: { text: string; by: string | Person | null; at: string } | null }[];
  events: { at: string; actor: string; action: string; detail: string | null }[];
};
export type Disagreement = {
  assessmentId: string;
  employee: string;
  jobRoleTitle: string;
  cycle: { id: string; name: string };
  skill: { id: string; name: string; required: number };
  originalDecision: { level?: number | null; by?: Person | null } | null;
  reason: string;
  at: string;
  secondReviewer: { id: string; name: string | null } | null;
};

/* ── master assessment templates ── */
export type Option = { value: string; label: string };
export type TemplateOptions = Record<"assessmentTypes" | "roleFamilies" | "proficiencyLevels" | "responseTypes" | "difficultyLevels", Option[]>;
export type AssessmentTemplate = {
  id: string;
  name: string;
  purpose: string;
  assessmentType: string;
  roleFamily: string;
  targetProficiency: string;
  durationMinutes: number;
  competencies: string[];
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  publishedAt: string | null;
  questionCount: number;
};
export type TemplateQuestion = {
  id: string;
  code: string;
  title: string;
  text: string;
  responseType: string;
  competency: string;
  difficulty: string;
  rubric: string;
  options: { id?: string; text: string; isCorrect: boolean }[];
};

export type AvatarUsage = { month: string; usedMinutes: number; allowanceMinutes: number; remainingMinutes: number };
