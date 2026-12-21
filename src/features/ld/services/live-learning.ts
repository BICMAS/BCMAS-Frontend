import { day } from "@/components/bcms/parts";

import type { TrainingStatus } from "../training-plan-data";

export const RESOURCE_TYPES = ["course", "article", "video", "book", "workshop", "mentoring"] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];

/** Tab and card labels for BCMS's resource types. */
export const RESOURCE_TYPE_LABEL: Record<ResourceType, string> = {
  course: "Courses",
  article: "Articles",
  video: "Videos",
  book: "Books",
  workshop: "Workshops",
  mentoring: "Mentoring",
};

/** One resource, for a training row's Learning Format. */
const FORMAT: Record<ResourceType, string> = {
  course: "Course",
  article: "Article",
  video: "Video",
  book: "Book",
  workshop: "Workshop",
  mentoring: "Mentoring",
};

/** A learning resource, as `GET /learning/resources` returns it. */
export type BcmsResource = {
  id: string;
  title: string;
  provider: string;
  type: ResourceType;
  url: string | null;
  description: string;
  durationMinutes: number | null;
  skills: { skillKey: string; name: string | null }[];
  level: number | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type BcmsTrainingStatus = "assigned" | "in_progress" | "completed" | "cancelled";

/** Training allocated to an employee, as `GET /training-plan` returns it. */
export type BcmsTraining = {
  id: string;
  employee: { id: string; name: string };
  resource: { id: string; title: string; type: ResourceType; url: string | null; provider: string } | null;
  title: string;
  skill: { skillKey: string; name: string | null } | null;
  dueDate: string | null;
  overdue: boolean;
  status: BcmsTrainingStatus;
  notes: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  /** Learning managers and the employee's line manager. */
  canManage: boolean;
  /** The employee themselves. */
  canUpdateProgress: boolean;
};

export type BcmsTrainingList = {
  training: BcmsTraining[];
  summary: { assigned: number; inProgress: number; completed: number; overdue: number };
};

/** One employee's development plan in `GET /development-plans`. */
export type BcmsPlanSummary = {
  employee: {
    id: string;
    name: string;
    jobRole: { id: string; title: string } | null;
    department: { id: string; name: string } | null;
  };
  score: number | null;
  gaps: number;
  notAssessed: number;
  goals: { active: number; completed: number };
  training: { open: number; completed: number };
};

export type BcmsPlanSkill = {
  skillKey: string;
  name: string;
  category: string | null;
  requiredLevel: number | null;
  selfAssessedLevel: number | null;
  verifiedLevel: number | null;
  gap: number | null;
  status: string;
};

/** One employee's plan, `GET /development-plans/:employeeId`: the lists replace the summary's counts. */
export type BcmsPlan = Omit<BcmsPlanSummary, "goals" | "training"> & {
  skills: BcmsPlanSkill[];
  priorities: { skillKey: string; name: string; requiredLevel: number | null; verifiedLevel: number | null; gap: number | null; reason: string }[];
  goals: { id: string; title: string; skill: { skillKey: string; name: string } | null; status: string; progress: number; dueDate: string | null }[];
  training: BcmsTraining[];
  suggestedResources: BcmsResource[];
};

/** "45 min", "2 h", "2 h 30 min". */
export function duration(minutes: number | null): string {
  if (!minutes) return "";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** The small line at the bottom of a resource card: its length and level, if known. */
export const resourceMeta = (r: Pick<BcmsResource, "durationMinutes" | "level">) =>
  [duration(r.durationMinutes), r.level ? `Level ${r.level}` : ""].filter(Boolean).join(" · ");

/** A resource's skills as tags, e.g. "Cloud Security (L3)". */
export const resourceTags = (r: Pick<BcmsResource, "skills" | "level">) =>
  r.skills.flatMap((s) => (s.name ? [r.level ? `${s.name} (L${r.level})` : s.name] : []));

/** The Training Plan's status for a BCMS training item. */
export function trainingStatus(t: Pick<BcmsTraining, "status" | "overdue">): TrainingStatus {
  if (t.status === "cancelled") return "Cancelled";
  if (t.status === "completed") return "Completed";
  if (t.overdue) return "Overdue";
  return t.status === "in_progress" ? "In Progress" : "Planned";
}

export const trainingFormat = (t: Pick<BcmsTraining, "resource">) => (t.resource ? FORMAT[t.resource.type] ?? t.resource.type : "Custom");

/** When it was finished, else when it is due. */
export function trainingCompletion(t: Pick<BcmsTraining, "completedAt" | "dueDate">): string | null {
  if (t.completedAt) return day(t.completedAt);
  return t.dueDate ? `Due ${day(t.dueDate)}` : null;
}

/** The statuses this person may move a training item to, given what BCMS allows them. */
export function statusChoices(t: Pick<BcmsTraining, "status" | "canManage" | "canUpdateProgress">): BcmsTrainingStatus[] {
  if (t.canManage) return ["assigned", "in_progress", "completed", "cancelled"];
  if (t.canUpdateProgress && t.status !== "cancelled") return ["in_progress", "completed"];
  return [];
}

export const STATUS_CHOICE_LABEL: Record<BcmsTrainingStatus, string> = {
  assigned: "Planned",
  in_progress: "In Progress",
  completed: "Completed",
  cancelled: "Cancelled",
};
