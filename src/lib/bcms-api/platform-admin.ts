import { cookies } from "next/headers";

import type { z } from "zod";

import type { UserPortal } from "@/types";

import { bcmsApiConfig, getCurrentUser, type BcmsApiConfig } from "./index";

const noStore = { "cache-control": "no-store" };

/** A JSON error reply in this app's `{ error: { code, message } }` shape, never cached. */
export const apiError = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status, headers: noStore });

export const apiOk = (body: unknown) => Response.json(body, { headers: noStore });

/** A BCMS refusal as this app's error reply, with the fields it complains about. */
export const apiFailure = (result: { status: number; code: string; message: string; fields?: Record<string, string> }) =>
  Response.json(
    { error: { code: result.code, message: result.message, ...(result.fields ? { fields: result.fields } : {}) } },
    { status: result.status, headers: noStore },
  );

/** The request's JSON body checked against a schema, or the 400 reply to send. */
export async function readBody<T>(request: Request, schema: z.ZodType<T>): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (parsed.success) return { ok: true, data: parsed.data };
  const fields = Object.fromEntries(parsed.error.issues.map((issue) => [issue.path.join(".") || "body", issue.message]));
  return { ok: false, response: apiFailure({ status: 400, code: "BAD_REQUEST", message: "Check the details.", fields }) };
}

/** Ids as BCMS writes them, checked before they go into a URL. */
export const isBcmsId = (id: string) => /^[A-Za-z0-9_-]{1,128}$/.test(id);

export type PortalCheck = { ok: true; config: BcmsApiConfig; token: string } | { ok: false; response: Response };
export type PlatformAdminCheck = PortalCheck;

/**
 * For routes only some portals may use. The session is checked with BCMS's /auth/me, because only the
 * backend can say whose token this is and what their role is.
 */
export async function requirePortal(portal: UserPortal, forbidden: string): Promise<PortalCheck> {
  const config = bcmsApiConfig();
  if (!config.baseUrl) return { ok: false, response: apiError(404, "NOT_CONFIGURED", "This app is not connected to BCMS.") };
  const token = (await cookies()).get(config.sessionCookie)?.value;
  if (!token) return { ok: false, response: apiError(401, "SIGNED_OUT", "Sign in with BCMS to continue.") };
  const me = await getCurrentUser(config, token);
  if (!me.ok) {
    return {
      ok: false,
      response:
        me.status === 401
          ? apiError(401, "SESSION_ENDED", "Your session has ended. Please sign in again.")
          : apiError(502, "UNAVAILABLE", "BCMS is unavailable right now."),
    };
  }
  if (me.user.portal !== portal) return { ok: false, response: apiError(403, "FORBIDDEN", forbidden) };
  return { ok: true, config, token };
}

/** For routes only the Platform Super Admin may use. */
export const requirePlatformAdmin = () => requirePortal("platform_super_admin", "Only the Platform Super Admin can do this.");

/** For routes only the HR Admin (organisation admin) may use. */
export const requireHrAdmin = () => requirePortal("organisation_admin", "Only the HR Admin can do this.");

/**
 * For routes any signed-in person may call, where BCMS itself checks their permissions (e.g. roles.manage):
 * only the session's token is needed.
 */
export async function requireSignedIn(): Promise<PortalCheck> {
  const config = bcmsApiConfig();
  if (!config.baseUrl) return { ok: false, response: apiError(404, "NOT_CONFIGURED", "This app is not connected to BCMS.") };
  const token = (await cookies()).get(config.sessionCookie)?.value;
  if (!token) return { ok: false, response: apiError(401, "SIGNED_OUT", "Sign in with BCMS to continue.") };
  return { ok: true, config, token };
}
