import { getRole } from "@/lib/bcms-api";
import { apiError, apiOk, requireHrAdmin } from "@/lib/bcms-api/platform-admin";

const ROLE_ID = /^[A-Za-z0-9_-]{1,128}$/;

type Context = { params: Promise<{ id: string }> };

/** One role and its skill requirements from BCMS (`GET /api/v1/roles/{role_id}`). HR Admin only. */
export async function GET(_request: Request, context: Context) {
  const admin = await requireHrAdmin();
  if (!admin.ok) return admin.response;
  const { id } = await context.params;
  if (!ROLE_ID.test(id)) return apiError(400, "BAD_ID", "That is not a role ID.");
  const result = await getRole(admin.config, admin.token, id);
  return result.ok ? apiOk({ role: result.role }) : apiError(result.status, result.code, result.message);
}
