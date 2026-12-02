import { cookies } from "next/headers";

import { bcmsApiConfig, getCurrentUser, type BcmsApiConfig } from "./index";

const noStore = { "cache-control": "no-store" };

/** A JSON error reply in this app's `{ error: { code, message } }` shape, never cached. */
export const apiError = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status, headers: noStore });

export const apiOk = (body: unknown) => Response.json(body, { headers: noStore });

export type PlatformAdminCheck = { ok: true; config: BcmsApiConfig; token: string } | { ok: false; response: Response };

/**
 * For routes only the Platform Super Admin may use. The session is checked with BCMS's /auth/me,
 * because only the backend can say whose token this is and what their role is.
 */
export async function requirePlatformAdmin(): Promise<PlatformAdminCheck> {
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
  if (me.user.portal !== "platform_super_admin") {
    return { ok: false, response: apiError(403, "FORBIDDEN", "Only the Platform Super Admin can do this.") };
  }
  return { ok: true, config, token };
}
