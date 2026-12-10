import { createDepartment, isSameOrigin } from "@/lib/bcms-api";
import { apiError, apiFailure, readBody, requireSignedIn } from "@/lib/bcms-api/platform-admin";
import { departmentBody } from "@/lib/bcms-api/structure-schemas";

/** Adds a department (`POST /api/v1/org/departments`). BCMS requires `structure.manage`. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return apiError(403, "FORBIDDEN", "Not allowed.");
  const session = await requireSignedIn();
  if (!session.ok) return session.response;
  const body = await readBody(request, departmentBody);
  if (!body.ok) return body.response;
  const result = await createDepartment(session.config, session.token, body.data);
  return result.ok ? Response.json({ department: result.department }, { status: 201, headers: { "cache-control": "no-store" } }) : apiFailure(result);
}
