import { slugAvailable, tenantSlug } from "@/lib/bcms-api";
import { apiError, apiFailure, apiOk, requirePlatformAdmin } from "@/lib/bcms-api/platform-admin";

/** Whether a workspace address is free (`GET /api/v1/organisations/slug-availability?slug=`). Platform Super Admin only. */
export async function GET(request: Request) {
  const admin = await requirePlatformAdmin();
  if (!admin.ok) return admin.response;
  const slug = tenantSlug(new URL(request.url).searchParams.get("slug") ?? "");
  if (!slug) return apiError(400, "BAD_SLUG", "Use lowercase letters, numbers and hyphens.");
  const result = await slugAvailable(admin.config, admin.token, slug);
  return result.ok ? apiOk({ available: result.available }) : apiFailure(result);
}
