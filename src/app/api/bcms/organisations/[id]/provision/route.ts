import { isSameOrigin, provisionDraft } from "@/lib/bcms-api";
import { apiError, apiFailure, apiOk, isBcmsId, requirePlatformAdmin } from "@/lib/bcms-api/platform-admin";

type Context = { params: Promise<{ id: string }> };

/** Provisions a saved draft (`POST /api/v1/organisations/{id}/provision`). Platform Super Admin only, from this app's own pages. */
export async function POST(request: Request, context: Context) {
  if (!isSameOrigin(request)) return apiError(403, "FORBIDDEN", "Not allowed.");
  const admin = await requirePlatformAdmin();
  if (!admin.ok) return admin.response;
  const { id } = await context.params;
  if (!isBcmsId(id)) return apiError(400, "BAD_ID", "That is not a draft ID.");
  const result = await provisionDraft(admin.config, admin.token, id);
  return result.ok ? apiOk({ organisation: result.organisation }) : apiFailure(result);
}
