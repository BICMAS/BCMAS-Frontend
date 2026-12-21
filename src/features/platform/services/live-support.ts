/** BCMS's platform audit log and support (`/platform/audit`, `/platform/support/*`, super admins only). */

type Org = { id: string; name: string; reference: string | null; slug: string | null };
type Person = { id: string; name: string | null };
export type Pagination = { page: number; pageSize: number; total: number; totalPages: number };

export type AuditEntry = {
  id: string;
  at: string;
  actor: { id: string | null; name: string | null; email: string | null } | null;
  organisation: Org | null;
  supportSessionId: string | null;
  action: string;
  method: string;
  path: string;
  status: number;
  outcome: "success" | "failure";
  ip: string | null;
  userAgent: string | null;
};
export type AuditPage = { entries: AuditEntry[]; pagination: Pagination };

export type TicketStatus = "open" | "in_progress" | "resolved" | "closed";
export type TicketPriority = "low" | "normal" | "high" | "urgent";
export type Ticket = {
  id: string;
  reference: string;
  organisation: Org | null;
  subject: string;
  description: string;
  priority: TicketPriority;
  status: TicketStatus;
  contactEmail: string | null;
  createdBy: Person | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  sessions?: number;
};
export type TicketPage = { tickets: Ticket[]; counts: Record<TicketStatus, number>; pagination: Pagination };

export type SupportSession = {
  id: string;
  organisation: Org | null;
  superAdmin: Person | null;
  ticketId: string | null;
  reason: string;
  access: "read_only" | "full";
  state: "active" | "expired" | "ended";
  startedAt: string;
  expiresAt: string;
  endedAt: string | null;
  endedBy: Person | null;
};

export const TICKET_STATUS: Record<TicketStatus, { label: string; variant: "warning" | "info" | "success" | "secondary" }> = {
  open: { label: "Open", variant: "warning" },
  in_progress: { label: "In Progress", variant: "info" },
  resolved: { label: "Resolved", variant: "success" },
  closed: { label: "Closed", variant: "secondary" },
};
export const TICKET_PRIORITY: Record<TicketPriority, { label: string; variant: "error" | "warning" | "secondary" }> = {
  urgent: { label: "Urgent", variant: "error" },
  high: { label: "High", variant: "error" },
  normal: { label: "Normal", variant: "warning" },
  low: { label: "Low", variant: "secondary" },
};

export const isDone = (t: Pick<Ticket, "status">) => t.status === "resolved" || t.status === "closed";

/** Share of tickets resolved or closed, or null with none. */
export function resolutionRate(counts: Record<TicketStatus, number>): number | null {
  const total = counts.open + counts.in_progress + counts.resolved + counts.closed;
  return total ? Math.round((1000 * (counts.resolved + counts.closed)) / total) / 10 : null;
}

export type AuditCategory = "Assumed Access" | "Security" | "Provisioning" | "Change";

/** What kind of event an entry is, from its path: BCMS records the method and path of each change. */
export function auditCategory(e: Pick<AuditEntry, "supportSessionId" | "path">): AuditCategory {
  if (e.supportSessionId) return "Assumed Access";
  if (/^\/api\/v1\/auth\//.test(e.path)) return "Security";
  if (/^\/api\/v1\/(?:organisations|platform)(?:\/|$)/.test(e.path)) return "Provisioning";
  return "Change";
}

const VERB: Record<string, string> = { POST: "Created", PUT: "Updated", PATCH: "Updated", DELETE: "Deleted", GET: "Viewed" };

/** "Updated /org/settings (200)". */
export const auditSummary = (e: Pick<AuditEntry, "method" | "path" | "status">) =>
  `${VERB[e.method] ?? e.method} ${e.path.replace(/^\/api\/v1/, "")} (${e.status})`;

const AT = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
/** "21 Dec 2026, 09:30 UTC". */
export const atText = (iso: string) => `${AT.format(new Date(iso))} UTC`;

const TIME = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
export const timeText = (iso: string) => `${TIME.format(new Date(iso))} UTC`;

/** Initials for a person with no picture. */
export const initials = (name: string | null | undefined) =>
  (name ?? "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("") || "?";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: string | null | undefined): value is string => Boolean(value && UUID.test(value));

export type StartSessionInput = { organisationId: string; reason: string; ticketId?: string };
export type StartSessionReply = { ok: true; session: SupportSession } | { ok: false; message: string; fields: Record<string, string> };

/** Starts a support session through this app's own route, which keeps BCMS's tenant token on the server. */
export async function startSupportSession(input: StartSessionInput): Promise<StartSessionReply> {
  let response: Response;
  try {
    response = await fetch("/api/bcms/platform/support/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
  } catch {
    return { ok: false, message: "Could not reach BCMS. Reload the page to see whether the session started.", fields: {} };
  }
  const body = (await response.json().catch(() => null)) as { session?: SupportSession; error?: { message?: string; fields?: Record<string, string> } } | null;
  if (response.ok && body?.session) return { ok: true, session: body.session };
  return { ok: false, message: body?.error?.message ?? "BCMS could not start the session. Try again.", fields: body?.error?.fields ?? {} };
}
