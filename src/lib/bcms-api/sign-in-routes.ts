import { cookies } from "next/headers";

import { bcmsApiConfig, clientIp, isSameOrigin, type BcmsApiConfig, type SignInFailure, type SignInResult } from "./index";

/** Shared by this app's /api/auth routes. Tokens only ever go into httpOnly cookies. */

const noStore = { "cache-control": "no-store" };
const MFA_COOKIE = "bcms_mfa";
const MFA_SECONDS = 15 * 60;

export const authError = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers: noStore });
export const authJson = (body: unknown) => Response.json(body, { headers: noStore });

export function authFailure(result: SignInFailure): Response {
  return Response.json(
    { error: { code: result.code, message: result.message, fields: result.fields } },
    { status: result.status, headers: { ...noStore, ...(result.retryAfterSeconds ? { "retry-after": String(result.retryAfterSeconds) } : {}) } },
  );
}

type Opened = { ok: true; config: BcmsApiConfig; ip: string | null; body: Record<string, unknown> } | { ok: false; response: Response };

/** From this app's own pages only, with BCMS configured and a JSON body. */
export async function openAuthRequest(request: Request): Promise<Opened> {
  if (!isSameOrigin(request)) return { ok: false, response: authError(403, "FORBIDDEN", "Not allowed.") };
  const config = bcmsApiConfig();
  if (!config.baseUrl) return { ok: false, response: authError(404, "NOT_CONFIGURED", "Sign-in is not connected to BCMS.") };
  const body: unknown = await request.json().catch(() => null);
  return { ok: true, config, ip: clientIp(request), body: typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {} };
}

/** A text field of the body, or null when it is missing or longer than it can be. */
export function field(body: Record<string, unknown>, name: string, max: number): string | null {
  const value = body[name];
  return typeof value === "string" && value.trim() && value.length <= max ? value.trim() : null;
}

const cookieOptions = (config: BcmsApiConfig, maxAge: number) => ({ httpOnly: true, secure: config.production, sameSite: "lax" as const, path: "/", maxAge });

export async function keepMfaToken(config: BcmsApiConfig, mfaToken: string) {
  (await cookies()).set(MFA_COOKIE, mfaToken, cookieOptions(config, MFA_SECONDS));
}
export const readMfaToken = async () => (await cookies()).get(MFA_COOKIE)?.value ?? null;

/** Keeps the session, or the token a code must be sent with. Says which happened. */
export async function keepSignIn(config: BcmsApiConfig, result: SignInResult): Promise<"signed-in" | "mfa" | "failed"> {
  if (result.ok) {
    const store = await cookies();
    store.set(config.sessionCookie, result.token, cookieOptions(config, result.maxAgeSeconds));
    if (store.get(MFA_COOKIE)) store.delete(MFA_COOKIE);
    return "signed-in";
  }
  if (!result.mfaToken) return "failed";
  await keepMfaToken(config, result.mfaToken);
  return "mfa";
}
