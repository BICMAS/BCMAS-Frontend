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
  return Response.json(
    { inviteSent: result.inviteSent, inviteUrl: onThisApp(result.inviteUrl, request) },
    { headers: { "cache-control": "no-store" } },
  );
}

/**
 * The same token on this app's own /set-password page. BCMS builds the link from its APP_URL, which
 * may still be its localhost default; only the token matters, and the page that takes it is this app.
 */
function onThisApp(inviteUrl: string | null, request: Request): string | null {
  if (!inviteUrl) return null;
  const token = new URL(inviteUrl).searchParams.get("token");
  if (!token) return inviteUrl;
  const link = new URL("/set-password", new URL(request.url).origin);
  link.searchParams.set("token", token);
  return link.toString();
}
