import { listFeatures } from "@/lib/bcms-api";
import { apiFailure, apiOk, requirePlatformAdmin } from "@/lib/bcms-api/platform-admin";

/** The features an organisation can have (`GET /api/v1/organisations/features`). Platform Super Admin only. */
export async function GET() {
  const admin = await requirePlatformAdmin();
  if (!admin.ok) return admin.response;
  const result = await listFeatures(admin.config, admin.token);
  return result.ok ? apiOk({ features: result.features }) : apiFailure(result);
}
