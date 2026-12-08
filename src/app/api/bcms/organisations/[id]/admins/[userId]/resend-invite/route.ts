import { isSameOrigin, resendAdminInvite } from "@/lib/bcms-api";
import { apiError, requirePlatformAdmin } from "@/lib/bcms-api/platform-admin";

const ID = /^[A-Za-z0-9_-]{1,128}$/;

type Context = { params: Promise<{ id: string; userId: string }> };

/**
 * Resends an organisation admin's invitation (`POST /api/v1/organisations/{id}/admins/{userId}/resend-invite`)
 * and returns the new set-password link. Platform Super Admin only, from this app's own pages.
 */
export async function POST(request: Request, context: Context) {
  if (!isSameOrigin(request)) return apiError(403, "FORBIDDEN", "Not allowed.");
  const admin = await requirePlatformAdmin();
  if (!admin.ok) return admin.response;
  const { id, userId } = await context.params;
  if (!ID.test(id) || !ID.test(userId)) return apiError(400, "BAD_ID", "That is not an organisation or admin ID.");
  const result = await resendAdminInvite(admin.config, admin.token, id, userId);
  if (!result.ok) return apiError(result.status, result.code, result.message);
  return Response.json({ inviteSent: result.inviteSent, inviteUrl: result.inviteUrl }, { headers: { "cache-control": "no-store" } });
}
