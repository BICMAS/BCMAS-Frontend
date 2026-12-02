import { getSubscriptionTiers } from "@/lib/bcms-api";
import { apiError, apiOk, requirePlatformAdmin } from "@/lib/bcms-api/platform-admin";

/** The subscription tiers BCMS offers (`GET /api/v1/organisations/subscription-tiers`). Platform Super Admin only. */
export async function GET() {
  const admin = await requirePlatformAdmin();
  if (!admin.ok) return admin.response;
  const result = await getSubscriptionTiers(admin.config, admin.token);
  return result.ok ? apiOk({ tiers: result.tiers }) : apiError(result.status, result.code, result.message);
}
