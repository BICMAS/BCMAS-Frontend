import { deleteJobRole, getRole, isSameOrigin, updateJobRole } from "@/lib/bcms-api";
import { apiError, apiFailure, apiOk, isBcmsId, readBody, requireHrAdmin, requireSignedIn } from "@/lib/bcms-api/platform-admin";
import { jobRolePatch } from "@/lib/bcms-api/structure-schemas";

const ROLE_ID = /^[A-Za-z0-9_-]{1,128}$/;

type Context = { params: Promise<{ id: string }> };

/** One job role and its skills profile from BCMS (`GET /api/v1/job-roles/{id}`). HR Admin only. */
export async function GET(_request: Request, context: Context) {
  const admin = await requireHrAdmin();
  if (!admin.ok) return admin.response;
  const { id } = await context.params;
  if (!ROLE_ID.test(id)) return apiError(400, "BAD_ID", "That is not a role ID.");
  const result = await getRole(admin.config, admin.token, id);
  return result.ok ? apiOk({ role: result.role }) : apiError(result.status, result.code, result.message);
}

/** Changes a job role (`PATCH`). BCMS checks the person's permissions. */
export async function PATCH(request: Request, context: Context) {
  if (!isSameOrigin(request)) return apiError(403, "FORBIDDEN", "Not allowed.");
  const session = await requireSignedIn();
  if (!session.ok) return session.response;
  const { id } = await context.params;
  if (!isBcmsId(id)) return apiError(400, "BAD_ID", "That is not a role ID.");
  const body = await readBody(request, jobRolePatch);
  if (!body.ok) return body.response;
  const result = await updateJobRole(session.config, session.token, id, body.data);
  return result.ok ? apiOk({ role: result.role }) : apiFailure(result);
}

/** Deletes a job role (`DELETE`). BCMS checks the person's permissions. */
export async function DELETE(request: Request, context: Context) {
  if (!isSameOrigin(request)) return apiError(403, "FORBIDDEN", "Not allowed.");
  const session = await requireSignedIn();
  if (!session.ok) return session.response;
  const { id } = await context.params;
  if (!isBcmsId(id)) return apiError(400, "BAD_ID", "That is not a role ID.");
  const result = await deleteJobRole(session.config, session.token, id);
  return result.ok ? apiOk({ deleted: true }) : apiFailure(result);
}
