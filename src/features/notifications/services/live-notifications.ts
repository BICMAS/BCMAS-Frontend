import type { UserPortal } from "@/types";

import type { AppNotification } from "../types";

/** One of the signed-in person's notifications, as `GET /notifications` returns it. */
export type BcmsNotification = {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
  isRead: boolean;
};

export type BcmsNotificationPage = {
  notifications: BcmsNotification[];
  unreadCount: number;
  nextBefore: string | null;
};

/** How many to load: the most BCMS returns in one page. */
export const NOTIFICATION_PAGE_SIZE = 100;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Sent to the person whose assessment it is. */
const EMPLOYEE_ASSESSMENT = new Set([
  "assessment_opened",
  "more_evidence_requested",
  "deadline_extended",
  "adjustment_answered",
  "second_review_decided",
]);
/** Sent to whoever reviews the assessment. */
const REVIEWER_ASSESSMENT = new Set([
  "assessment_submitted",
  "reviewer_assigned",
  "adjustment_requested",
  "second_review_assigned",
]);
const GOOD_NEWS = new Set([
  "results_released",
  "change_approved",
  "vacancy_approved",
  "recruitment_assessment_approved",
  "training_completed",
  "second_review_decided",
]);
const NEEDS_ACTION = new Set([
  ...REVIEWER_ASSESSMENT,
  "more_evidence_requested",
  "vacancy_submitted",
  "vacancy_returned",
  "recruitment_assessment_submitted",
  "recruitment_assessment_returned",
  "change_rejected",
  "application_received",
  "candidate_assessment_completed",
  "candidate_interview_completed",
  "training_assigned",
]);

type Action = { label: string; href: string };

/** The id at the end of a BCMS link such as `/assessments/<id>`, if it is one. */
function idIn(link: string | null): string | null {
  const last = link?.split(/[?#]/)[0]?.split("/").filter(Boolean).at(-1);
  return last && UUID.test(last) ? last : null;
}

/**
 * Where a notification's button goes in this app. BCMS's links name its own resources
 * (`/assessments/<id>`, `/recruitment/vacancies/<id>`), so each kind is matched to the screen that
 * shows it for this person. Null when there is nothing to open, such as support access.
 */
export function notificationAction(n: Pick<BcmsNotification, "kind" | "link">, portal: UserPortal): Action | null {
  const id = idIn(n.link);
  const { kind } = n;

  if (kind === "results_released") return { label: "View Results", href: `/me/assessments/${id ?? "latest"}/results` };
  if (EMPLOYEE_ASSESSMENT.has(kind)) return { label: "Open Assessment", href: `/me/assessments/${id ?? "current"}/start` };
  if (REVIEWER_ASSESSMENT.has(kind)) {
    if (!id) return { label: "Open Verification", href: portal === "hr_ld_admin" ? "/assessments/cycles" : "/verification" };
    // The HR Business Partner portal has no Verification pages.
    return { label: "Review Assessment", href: portal === "hr_ld_admin" ? `/me/assessments/${id}/review` : `/verification/evidence/${id}` };
  }
  if (kind === "change_approved" || kind === "change_rejected") return { label: "View Employees", href: "/employees" };
  if (kind === "training_assigned" || kind === "training_completed") return { label: "Open Training Plan", href: "/training-plan" };
  if (kind === "vacancy_submitted") {
    if (portal === "line_manager") return { label: "Review Vacancy", href: id ? `/manager/vacancies/${id}` : "/manager/vacancies" };
    return { label: "Review Vacancy", href: id ? `/talent/vacancies/${id}` : "/talent/vacancies" };
  }
  if (kind === "vacancy_approved" || kind === "vacancy_returned") {
    return { label: "Open Vacancy", href: id ? `/talent/vacancies/${id}` : "/talent/vacancies" };
  }
  if (kind === "recruitment_assessment_submitted") {
    return { label: "Review Assessment", href: id ? `/talent/library/${id}/review` : "/talent/library" };
  }
  if (kind === "recruitment_assessment_approved" || kind === "recruitment_assessment_returned") {
    return { label: "Open Assessment", href: id ? `/talent/library/${id}` : "/talent/library" };
  }
  if (kind === "application_received" || kind.startsWith("candidate_")) {
    // Line managers see candidates through their vacancies, which need the vacancy's id as well.
    if (portal === "line_manager") return { label: "Open Recruitment", href: "/manager/recruitment" };
    return { label: "Open Candidate", href: id ? `/talent/candidates/${id}` : "/talent/candidates" };
  }
  return null;
}

function iconFor(kind: string): AppNotification["icon"] {
  if (kind.startsWith("training_")) return "learning";
  if (kind === "more_evidence_requested" || kind.startsWith("second_review_") || kind === "results_released") return "evidence";
  if (EMPLOYEE_ASSESSMENT.has(kind) || REVIEWER_ASSESSMENT.has(kind) || kind.includes("assessment")) return "assessment";
  return "system";
}

function toneFor(kind: string): AppNotification["tone"] {
  if (GOOD_NEWS.has(kind)) return "success";
  if (NEEDS_ACTION.has(kind)) return "info";
  return "neutral";
}

/** "Just now", "5 minutes ago", "Yesterday", "3 days ago", or the date for anything older than a week. */
export function relativeTime(iso: string, now: Date): string {
  const then = new Date(iso);
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60_000);
  if (Number.isNaN(minutes)) return "";
  if (minutes < 1) return "Just now";
  if (minutes < 60) return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return then.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/**
 * A BCMS notification in the shape the Notifications page shows. Unread ones are listed under "New";
 * the section is fixed when loaded, so marking one read doesn't move it. BCMS can't delete
 * notifications, so there is no Dismiss.
 */
export function toAppNotification(n: BcmsNotification, portal: UserPortal, now: Date): AppNotification {
  const action = notificationAction(n, portal);
  return {
    id: n.id,
    title: n.title,
    body: n.body ?? "",
    relativeTime: relativeTime(n.createdAt, now),
    tone: toneFor(n.kind),
    read: n.isRead,
    section: n.isRead ? "earlier" : "new",
    ...(action ? { primaryAction: action } : {}),
    icon: iconFor(n.kind),
  };
}
