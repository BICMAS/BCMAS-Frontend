import { getTenant } from "@/lib/bcms-api";
import { apiError, apiOk, requirePlatformAdmin } from "@/lib/bcms-api/platform-admin";

type Context = { params: Promise<{ slug: string }> };

/** Looks up a tenant by its address in BCMS (`GET /api/v1/tenants/{slug}`). Platform Super Admin only. */
export async function GET(_request: Request, context: Context) {
  const admin = await requirePlatformAdmin();
  if (!admin.ok) return admin.response;
  const { slug } = await context.params;
  const result = await getTenant(admin.config, slug, admin.token);
  return result.ok ? apiOk({ tenant: result.tenant }) : apiError(result.status, result.code, result.message);
}
