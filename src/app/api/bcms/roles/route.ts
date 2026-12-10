import { createJobRole, isSameOrigin } from "@/lib/bcms-api";
import { apiError, apiFailure, readBody, requireSignedIn } from "@/lib/bcms-api/platform-admin";
import { jobRoleBody } from "@/lib/bcms-api/structure-schemas";

/** Adds a job role (`POST /api/v1/job-roles`). BCMS checks the person's permissions. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return apiError(403, "FORBIDDEN", "Not allowed.");
  const session = await requireSignedIn();
  if (!session.ok) return session.response;
  const body = await readBody(request, jobRoleBody);
  if (!body.ok) return body.response;
  const result = await createJobRole(session.config, session.token, body.data);
  return result.ok ? Response.json({ role: result.role }, { status: 201, headers: { "cache-control": "no-store" } }) : apiFailure(result);
}
