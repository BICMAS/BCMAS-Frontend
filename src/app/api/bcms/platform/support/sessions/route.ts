import { z } from "zod";

import { isSameOrigin } from "@/lib/bcms-api";
import { apiError, apiFailure, readBody, requirePlatformAdmin } from "@/lib/bcms-api/platform-admin";

const body = z.object({
  organisationId: z.uuid("Choose the organisation"),
  reason: z.string().trim().min(10, "Give the reason (at least 10 characters)").max(1000),
  minutes: z.number().int().min(15).max(240).optional(),
  access: z.enum(["read_only", "full"]).optional(),
  ticketId: z.uuid().optional(),
});

/**
 * Starts a support session in a tenant (`POST /api/v1/platform/support/sessions`). Platform Super Admin only.
 * BCMS audits it and tells the tenant's admins. Its access token for the tenant is dropped here: this app
 * records sessions but does not yet act inside a tenant, so the token never reaches the browser.
 */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return apiError(403, "FORBIDDEN", "Not allowed.");
  const admin = await requirePlatformAdmin();
  if (!admin.ok) return admin.response;
  const input = await readBody(request, body);
  if (!input.ok) return input.response;

  let response: Response;
  try {
    response = await fetch(`${admin.config.baseUrl}/api/v1/platform/support/sessions`, {
      method: "POST",
      headers: { authorization: `Bearer ${admin.token}`, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(input.data),
      signal: AbortSignal.timeout(30_000),
      cache: "no-store",
    });
  } catch {
    return apiError(502, "UNAVAILABLE", "BCMS is unavailable right now. Reload the page to see whether the session started.");
  }
  const reply = (await response.json().catch(() => null)) as {
    session?: unknown;
    error?: { code?: unknown; message?: unknown; details?: unknown };
  } | null;
  if (response.ok && reply?.session && typeof reply.session === "object") {
    return Response.json({ session: reply.session }, { status: 201, headers: { "cache-control": "no-store" } });
  }
  const error = reply?.error;
  if (typeof error?.message !== "string") return apiError(502, "UNAVAILABLE", "BCMS could not answer. Try again shortly.");
  const fields = Array.isArray(error.details)
    ? Object.fromEntries(
        (error.details as { path?: unknown; message?: unknown }[]).flatMap((d) => (typeof d?.path === "string" && typeof d.message === "string" ? [[d.path, d.message]] : [])),
      )
    : undefined;
  return apiFailure({ status: response.status, code: typeof error.code === "string" ? error.code : "ERROR", message: error.message, fields });
}
