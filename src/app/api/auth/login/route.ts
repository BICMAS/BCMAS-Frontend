import { bcmsApiConfig, clientIp, isSameOrigin, signIn } from "@/lib/bcms-api";
import { authFailure, authJson, keepSignIn } from "@/lib/bcms-api/sign-in-routes";

/** Signs in with the BCMS backend. The token goes into an httpOnly cookie; the reply holds only the person, or that a code is needed. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return Response.json({ error: { code: "FORBIDDEN", message: "Not allowed." } }, { status: 403 });
  const config = bcmsApiConfig();
  if (!config.baseUrl) {
    return Response.json({ error: { code: "NOT_CONFIGURED", message: "Sign-in is not connected to BCMS." } }, { status: 404 });
  }
  const body = (await request.json().catch(() => null)) as { email?: unknown; password?: unknown } | null;
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!email || !password || email.length > 320 || password.length > 1024) {
    return Response.json({ error: { code: "BAD_REQUEST", message: "Enter your email and password." } }, { status: 400 });
  }

  const result = await signIn(config, { email, password, ip: clientIp(request) });
  const kept = await keepSignIn(config, result);
  if (kept === "mfa") return authJson({ mfaRequired: true });
  return result.ok ? authJson({ user: result.user }) : authFailure(result);
}
