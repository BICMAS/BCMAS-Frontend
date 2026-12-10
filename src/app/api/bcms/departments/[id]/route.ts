import { deleteDepartment, isSameOrigin, updateDepartment } from "@/lib/bcms-api";
import { apiError, apiFailure, apiOk, isBcmsId, readBody, requireSignedIn } from "@/lib/bcms-api/platform-admin";
import { departmentPatch } from "@/lib/bcms-api/structure-schemas";

type Context = { params: Promise<{ id: string }> };

/** Changes a department (`PATCH`). BCMS checks the person's permissions. */
export async function PATCH(request: Request, context: Context) {
  if (!isSameOrigin(request)) return apiError(403, "FORBIDDEN", "Not allowed.");
  const session = await requireSignedIn();
  if (!session.ok) return session.response;
  const { id } = await context.params;
  if (!isBcmsId(id)) return apiError(400, "BAD_ID", "That is not a department ID.");
  const body = await readBody(request, departmentPatch);
  if (!body.ok) return body.response;
  const result = await updateDepartment(session.config, session.token, id, body.data);
  return result.ok ? apiOk({ department: result.department }) : apiFailure(result);
}

/** Deletes a department (`DELETE`). BCMS checks the person's permissions. */
export async function DELETE(request: Request, context: Context) {
  if (!isSameOrigin(request)) return apiError(403, "FORBIDDEN", "Not allowed.");
  const session = await requireSignedIn();
  if (!session.ok) return session.response;
  const { id } = await context.params;
  if (!isBcmsId(id)) return apiError(400, "BAD_ID", "That is not a department ID.");
  const result = await deleteDepartment(session.config, session.token, id);
  return result.ok ? apiOk({ deleted: true }) : apiFailure(result);
}
