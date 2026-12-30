import { bcmsApiConfig, isSameOrigin, type BcmsApiConfig } from "./index";

/**
 * Server-only pass-through to the BCMS backend: the browser calls `/api/bcms/v1/<path>` on this app,
 * and the session's token is added here from its httpOnly cookie. BCMS itself checks the person's
 * permissions and the request's details on every call.
 *
 * Only the endpoints listed below can be reached. Anything else (the AI service's data, platform
 * calls with their own routes, endpoints added later) answers 404 until it is added on purpose.
 */

type Kind = "json" | "upload";
/** `open`: a candidate page's endpoint, reached without signing in and never sent the session. */
type Endpoint = { method: string; pattern: RegExp; kind: Kind; timeoutMs: number; open?: boolean };

const ID = "[0-9a-fA-F-]{36}";
const JSON_TIMEOUT = 30_000;
const UPLOAD_TIMEOUT = 120_000;
/** Writing a skills profile waits for the AI model. */
const GENERATE_TIMEOUT = 180_000;

function endpoint(method: string, path: string, kind: Kind = "json", timeoutMs = kind === "upload" ? UPLOAD_TIMEOUT : JSON_TIMEOUT): Endpoint {
  return { method, pattern: new RegExp(`^${path.replaceAll(":id", ID)}$`), kind, timeoutMs };
}

/** A careers page slug and a candidate link's token. */
const SLUG = "[a-z0-9-]{1,60}";
const TOKEN = "[A-Za-z0-9_-]{20,200}";

/** Public candidate pages: the link (or the careers page) is the credential, not a session. */
function openEndpoint(method: string, path: string, kind: Kind = "json"): Endpoint {
  return { ...endpoint(method, path.replaceAll(":slug", SLUG).replaceAll(":token", TOKEN), kind), open: true };
}

const ENDPOINTS: Endpoint[] = [
  // Candidate pages (no sign-in)
  openEndpoint("GET", "public/careers/:slug"),
  openEndpoint("GET", "public/careers/:slug/vacancies/:id"),
  openEndpoint("POST", "public/careers/:slug/vacancies/:id/apply", "upload"),
  openEndpoint("GET", "public/assessments/:token"),
  openEndpoint("POST", "public/assessments/:token/(?:start|submit|events|camera)"),
  // An organisation's logo, for <img> tags (public in BCMS)
  openEndpoint("GET", "tenants/:slug/logo"),
  openEndpoint("GET", "public/interviews/:token"),
  openEndpoint("POST", "public/interviews/:token/(?:submit|events|camera)"),
  openEndpoint("POST", "public/cv-bank/withdraw"),
  // Organisation drafts (Platform Super Admin)
  endpoint("DELETE", "organisations/:id"),
  // Access roles and users
  endpoint("GET", "roles"),
  endpoint("GET", "roles/:id"),
  endpoint("PATCH", "roles/:id"),
  endpoint("DELETE", "roles/:id"),
  endpoint("GET", "users"),
  endpoint("GET", "users/:id"),
  endpoint("POST", "users"),
  endpoint("PATCH", "users/:id"),
  endpoint("POST", "users/:id/resend-invite"),
  // Departments and job roles, for the pick lists and the skills profile
  endpoint("GET", "org/departments"),
  endpoint("POST", "org/import"),
  endpoint("GET", "job-roles"),
  endpoint("GET", "job-roles/levels"),
  endpoint("POST", "job-roles/bulk", "json", 90_000),
  endpoint("GET", "job-roles/:id"),
  endpoint("PATCH", "job-roles/:id"),
  endpoint("POST", "job-roles/extract-text", "upload"),
  endpoint("POST", "job-roles/:id/profile/generate", "json", GENERATE_TIMEOUT),
  endpoint("POST", "job-roles/:id/profile/(?:submit|approve|request-changes|reopen)"),
  endpoint("GET", "job-roles/:id/profile/versions"),
  endpoint("POST", "job-roles/:id/profile/versions/:id/restore"),
  endpoint("POST", "job-roles/:id/skills"),
  endpoint("PUT", "job-roles/:id/skills/approval"),
  endpoint("PATCH", "job-roles/:id/skills/:id"),
  endpoint("DELETE", "job-roles/:id/skills/:id"),
  // Employees and their approvals
  endpoint("GET", "employees"),
  endpoint("POST", "employees"),
  endpoint("POST", "employees/import", "json", 90_000),
  endpoint("GET", "employees/:id"),
  endpoint("PATCH", "employees/:id"),
  endpoint("POST", "employees/:id/remove"),
  endpoint("GET", "employee-changes"),
  endpoint("POST", "employee-changes", "json", 90_000),
  endpoint("GET", "employee-changes/settings"),
  endpoint("PUT", "employee-changes/settings"),
  endpoint("GET", "employee-changes/:id"),
  endpoint("POST", "employee-changes/:id/(?:approve|reject|cancel)", "json", 90_000),
  // Manager Hub and the employee's own skills
  // The signed-in person's sign-in backup codes (making them needs their password)
  endpoint("GET", "auth/mfa/backup-codes"),
  endpoint("POST", "auth/mfa/backup-codes"),
  endpoint("GET", "manager/team/overview"),
  endpoint("GET", "manager/team"),
  endpoint("GET", "manager/team/(?:skill-gaps|export)"),
  endpoint("GET", "manager/team/members/:id/capabilities"),
  endpoint("POST", "manager/team/members/:id/capabilities/verify"),
  // A report's own evidence, which their line manager accepts or asks more of
  endpoint("GET", "manager/team/members/:id/evidence"),
  endpoint("GET", "manager/team/members/:id/evidence/:id/files/:id", "json", UPLOAD_TIMEOUT),
  endpoint("POST", "manager/team/members/:id/evidence/:id/review"),
  endpoint("GET", "me/capabilities"),
  // AI Talent Assessment: an employee's assessments (BE-072), and HR giving them out
  endpoint("GET", "me/assessments"),
  endpoint("GET", "talent/assessments"),
  endpoint("POST", "talent/assessments"),
  endpoint("DELETE", "talent/assessments/:id"),
  endpoint("GET", "talent/assessments/:id/delivery"),
  endpoint("POST", "talent/assessments/:id/responses"),
  endpoint("PATCH", "talent/assessments/:id/rubric/:id"),
  endpoint("POST", "talent/assessments/:id/reports"),
  endpoint("PUT", "me/capabilities"),
  // The employee's own goals, evidence locker and growth timeline
  endpoint("GET", "me/goals"),
  endpoint("POST", "me/goals"),
  endpoint("GET", "me/goals/:id"),
  endpoint("PATCH", "me/goals/:id"),
  endpoint("GET", "me/evidence"),
  endpoint("POST", "me/evidence", "upload"),
  endpoint("GET", "me/evidence/:id/files/:id", "json", UPLOAD_TIMEOUT),
  endpoint("GET", "me/timeline"),
  // Assessment cycles, assessments and second reviews
  endpoint("GET", "assessment-cycles"),
  endpoint("POST", "assessment-cycles"),
  endpoint("POST", "assessment-cycles/schedule"),
  endpoint("GET", "assessment-cycles/:id"),
  endpoint("GET", "assessment-cycles/:id/assessments"),
  endpoint("POST", "assessment-cycles/:id/(?:activate|close|calibration|release)", "json", 150_000),
  endpoint("GET", "assessments/(?:mine|mine/results|review-queue|results)"),
  endpoint("GET", "assessments/:id"),
  endpoint("PUT", "assessments/:id/items/:id/(?:self-rating|written)"),
  endpoint("POST", "assessments/:id/items/:id/decision"),
  endpoint("POST", "assessments/:id/items/:id/disagreement(?:/reviewer|/decision)?"),
  endpoint("POST", "assessments/:id/evidence", "upload"),
  endpoint("GET", "assessments/:id/evidence/:id/files/:id", "json", UPLOAD_TIMEOUT),
  endpoint("POST", "assessments/:id/(?:submit|extension|reviewer|adjustments)"),
  endpoint("GET", "assessments/:id/reviewer-options"),
  endpoint("POST", "assessments/:id/adjustments/\\d{1,4}/response"),
  endpoint("GET", "disagreements"),
  // Master assessment templates (Platform Super Admin)
  endpoint("GET", "assessment-templates(?:/options)?"),
  endpoint("POST", "assessment-templates"),
  endpoint("GET", "assessment-templates/:id"),
  endpoint("PATCH", "assessment-templates/:id"),
  endpoint("DELETE", "assessment-templates/:id"),
  endpoint("POST", "assessment-templates/:id/(?:publish|archive|restore|questions)"),
  endpoint("GET", "assessment-templates/:id/questions"),
  endpoint("PUT", "assessment-templates/:id/questions/order"),
  endpoint("GET", "assessment-templates/:id/questions/:id"),
  endpoint("PATCH", "assessment-templates/:id/questions/:id"),
  endpoint("DELETE", "assessment-templates/:id/questions/:id"),
  // The organisation's recruitment assessment library
  endpoint("GET", "org-assessments(?:/templates)?"),
  endpoint("GET", "org-assessments/templates/:id"),
  endpoint("POST", "org-assessments"),
  endpoint("GET", "org-assessments/:id"),
  endpoint("PATCH", "org-assessments/:id"),
  endpoint("DELETE", "org-assessments/:id"),
  endpoint("POST", "org-assessments/:id/(?:copy|submit|withdraw|approve|return|revise|discard-revision|retire|questions)"),
  endpoint("GET", "org-assessments/:id/versions(?:/[1-9][0-9]{0,5})?"),
  endpoint("POST", "org-assessments/:id/questions/:id/review"),
  endpoint("PUT", "org-assessments/:id/questions/order"),
  endpoint("PATCH", "org-assessments/:id/questions/:id"),
  endpoint("DELETE", "org-assessments/:id/questions/:id"),
  // Skills library and the organisation's level framework
  endpoint("GET", "skills"),
  endpoint("POST", "skills"),
  endpoint("GET", "skills/framework"),
  endpoint("PUT", "skills/framework"),
  endpoint("GET", "skills/duplicates"),
  endpoint("GET", "skills/:id"),
  endpoint("PATCH", "skills/:id"),
  // Recruitment: vacancies, candidates and the CV bank
  endpoint("GET", "vacancies"),
  endpoint("POST", "vacancies"),
  endpoint("GET", "vacancies/:id"),
  endpoint("PATCH", "vacancies/:id"),
  endpoint("DELETE", "vacancies/:id"),
  endpoint("POST", "vacancies/:id/(?:submit|approve|return|publish|pause|close)"),
  endpoint("GET", "applications"),
  endpoint("GET", "applications/:id"),
  endpoint("GET", "applications/:id/cv", "json", UPLOAD_TIMEOUT),
  endpoint("POST", "applications/:id/(?:notes|assessment-invite|interview-invite|stage|hiring-decision|hiring-override|refer)"),
  endpoint("PUT", "applications/:id/cv-analysis"),
  endpoint("PUT", "applications/:id/cv-issue"),
  endpoint("DELETE", "applications/:id/cv-issue"),
  endpoint("PUT", "applications/:id/interviews/:id/answers/q(?:[1-9]|10)"),
  endpoint("POST", "applications/:id/interviews/:id/camera-waiver"),
  endpoint("PUT", "applications/:id/assessments/:id/written/:id"),
  endpoint("POST", "applications/:id/assessments/:id/(?:resend|extra-time|camera-waiver)"),
  endpoint("GET", "applications/:id/emails"),
  endpoint("GET", "vacancies/:id/emails"),
  endpoint("GET", "cv-bank"),
  endpoint("POST", "cv-bank", "upload"),
  endpoint("PATCH", "cv-bank/:id"),
  endpoint("DELETE", "cv-bank/:id"),
  endpoint("GET", "cv-bank/:id/cv", "json", UPLOAD_TIMEOUT),
  endpoint("POST", "cv-bank/:id/invite"),
  endpoint("PUT", "cv-bank/:id/fit-checks/:id"),
  endpoint("GET", "cv-bank/:id/emails"),
  // Approved organisation assessments, for a vacancy's assessment
  endpoint("GET", "org-assessments"),
  // The signed-in person's notifications
  endpoint("GET", "notifications"),
  endpoint("POST", "notifications/read-all"),
  endpoint("POST", "notifications/:id/read"),
  endpoint("DELETE", "notifications/:id"),
  // Learning library, training plan and development plans (the L&D Library feature)
  endpoint("GET", "learning/resources"),
  endpoint("POST", "learning/resources"),
  endpoint("PATCH", "learning/resources/:id"),
  endpoint("GET", "training-plan"),
  endpoint("POST", "training-plan"),
  endpoint("PATCH", "training-plan/:id"),
  endpoint("GET", "development-plans"),
  endpoint("GET", "development-plans/:id"),
  // Saving an approved AI development plan (BE-052) and approved changes to it (BE-053)
  endpoint("POST", "development-plans"),
  endpoint("PATCH", "development-plans/:id"),
  // Organisation insights (reports.view and the Reports feature)
  endpoint("GET", "insights/overview"),
  endpoint("GET", "insights/gaps"),
  endpoint("GET", "insights/learning"),
  endpoint("GET", "insights/cycles"),
  // Organisation settings and sign-in (organisation admins)
  endpoint("GET", "org/settings"),
  endpoint("PUT", "org/settings"),
  endpoint("PUT", "org/settings/logo", "upload"),
  endpoint("DELETE", "org/settings/logo"),
  endpoint("GET", "org/sso"),
  endpoint("PUT", "org/sso"),
  // Video avatar minutes. Sessions are started by /api/avatar/session; the browser ends them here when
  // the video stops, so only the minutes it ran count.
  endpoint("GET", "avatar/usage"),
  endpoint("POST", "avatar/sessions/:id/end"),
  // Platform audit log and support (super admins). Support sessions start through
  // /api/bcms/platform/support/sessions, which keeps BCMS's tenant token on the server.
  endpoint("GET", "platform/audit"),
  endpoint("GET", "platform/support/tickets"),
  endpoint("POST", "platform/support/tickets"),
  endpoint("PATCH", "platform/support/tickets/:id"),
  endpoint("GET", "platform/support/sessions"),
  endpoint("POST", "platform/support/sessions/:id/end"),
];

export function findEndpoint(method: string, path: string): Endpoint | null {
  return ENDPOINTS.find((e) => e.method === method && e.pattern.test(path)) ?? null;
}

/** The backend reads at most 1 MB of JSON. */
const MAX_JSON_BYTES = 1_000_000;
/** Ten evidence files of 10 MB, plus the form around them. */
const MAX_UPLOAD_BYTES = 101 * 1024 * 1024;

const noStore = { "cache-control": "no-store" };
const problem = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers: noStore });

function readCookie(header: string | null, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) {
      try {
        return decodeURIComponent(part.slice(at + 1).trim()) || null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Forwards one browser request to BCMS as the signed-in person. */
export async function passToBcms(
  request: Request,
  segments: string[],
  config: BcmsApiConfig = bcmsApiConfig(),
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const found = findEndpoint(request.method, segments.join("/"));
  if (!found) return problem(404, "NOT_FOUND", "Not found.");
  const writes = request.method !== "GET";
  if (writes && !isSameOrigin(request)) return problem(403, "FORBIDDEN", "Not allowed.");
  if (!config.baseUrl) return problem(404, "NOT_CONFIGURED", "This app is not connected to BCMS.");
  const token = found.open ? null : readCookie(request.headers.get("cookie"), config.sessionCookie);
  if (!found.open && !token) return problem(401, "SIGNED_OUT", "Sign in with BCMS to continue.");

  const headers: Record<string, string> = { accept: request.headers.get("accept") ?? "application/json" };
  // Candidate pages never act as whoever happens to be signed in on this browser.
  if (token) headers.authorization = `Bearer ${token}`;
  const init: RequestInit & { duplex?: "half" } = {
    method: request.method,
    headers,
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.any([request.signal, AbortSignal.timeout(found.timeoutMs)]),
  };
  if (writes && found.kind === "upload") {
    const type = request.headers.get("content-type") ?? "";
    if (!type.startsWith("multipart/form-data")) return problem(415, "UNSUPPORTED_BODY", "Send the file as a form.");
    const size = Number(request.headers.get("content-length"));
    if (!Number.isFinite(size) || size <= 0) return problem(411, "LENGTH_REQUIRED", "The size of the upload is missing.");
    if (size > MAX_UPLOAD_BYTES) return problem(413, "FILE_TOO_LARGE", "The files are too large.");
    headers["content-type"] = type;
    // Streamed, so a large upload is never held in this server's memory.
    init.body = request.body;
    init.duplex = "half";
  } else if (writes) {
    const body = await request.text();
    if (new TextEncoder().encode(body).length > MAX_JSON_BYTES) return problem(413, "BODY_TOO_LARGE", "That is too much to send at once.");
    if (body) {
      headers["content-type"] = "application/json";
      init.body = body;
    }
  }

  let response: Response;
  try {
    const url = `${config.baseUrl}/api/v1/${segments.join("/")}${new URL(request.url).search}`;
    response = await fetchImpl(url, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      return problem(504, "TIMEOUT", writes ? "BCMS took too long to answer. Reload the page to see whether the change was saved." : "BCMS took too long to answer. Try again.");
    }
    return problem(502, "UNAVAILABLE", "BCMS is unavailable right now. Try again shortly.");
  }

  if (response.status === 204) return new Response(null, { status: 204, headers: noStore });
  const type = response.headers.get("content-type") ?? "";
  if (!response.ok) {
    // BCMS's own words for a refusal; anything that isn't its error format (a proxy's page) is replaced.
    const body: unknown = type.includes("json") ? await response.json().catch(() => null) : null;
    const error = body && typeof body === "object" ? (body as { error?: { code?: unknown; message?: unknown; details?: unknown } }).error : null;
    if (typeof error?.message !== "string") return problem(response.status >= 400 ? response.status : 502, "UNAVAILABLE", "BCMS could not answer. Try again shortly.");
    return Response.json(
      { error: { code: typeof error.code === "string" ? error.code : "ERROR", message: error.message, ...(error.details ? { details: error.details } : {}) } },
      { status: response.status, headers: noStore },
    );
  }
  const out = new Headers({ ...noStore, "content-type": type || "application/octet-stream", "x-content-type-options": "nosniff" });
  if (!type.includes("json")) {
    // Files people uploaded, and CSV exports: always downloaded, never shown as a page of this app.
    const disposition = response.headers.get("content-disposition");
    out.set("content-disposition", disposition?.startsWith("attachment") ? disposition : "attachment");
  }
  return new Response(response.body, { status: response.status, headers: out });
}
