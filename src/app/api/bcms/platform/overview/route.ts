import { getPlatformOverview } from "@/lib/bcms-api";
import { apiError, apiOk, requirePlatformAdmin } from "@/lib/bcms-api/platform-admin";

/** A whole number from the query within [min, max], or the fallback when it is missing. Null when it is not one. */
function bounded(raw: string | null, fallback: number, min: number, max: number) {
  if (raw === null || raw === "") return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

/** The Platform Super Admin dashboard from BCMS (`GET /api/v1/platform/overview?months=5&limit=5`). */
export async function GET(request: Request) {
  const admin = await requirePlatformAdmin();
  if (!admin.ok) return admin.response;
  const params = new URL(request.url).searchParams;
  const months = bounded(params.get("months"), 5, 1, 24);
  const limit = bounded(params.get("limit"), 5, 1, 50);
  if (months === null || limit === null) return apiError(400, "BAD_REQUEST", "months must be 1–24 and limit 1–50.");
  const result = await getPlatformOverview(admin.config, admin.token, { months, limit });
  return result.ok ? apiOk({ overview: result.overview }) : apiError(result.status, result.code, result.message);
}
