import { exportDepartments } from "@/lib/bcms-api";
import { apiFailure, requireSignedIn } from "@/lib/bcms-api/platform-admin";

/** The departments as a CSV file (`GET /api/v1/org/departments/export`). */
export async function GET() {
  const session = await requireSignedIn();
  if (!session.ok) return session.response;
  const result = await exportDepartments(session.config, session.token);
  if (!result.ok) return apiFailure(result);
  return new Response(result.csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="departments-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    },
  });
}
