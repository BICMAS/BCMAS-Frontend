import { listPermissions } from "@/lib/bcms-api";
import { apiError, apiOk, requireSignedIn } from "@/lib/bcms-api/platform-admin";

/** Every permission an access role can grant (`GET /api/v1/roles/permissions`). BCMS requires `roles.view`. */
export async function GET() {
  const session = await requireSignedIn();
  if (!session.ok) return session.response;
  const result = await listPermissions(session.config, session.token);
  return result.ok ? apiOk({ permissions: result.permissions }) : apiError(result.status, result.code, result.message);
}
