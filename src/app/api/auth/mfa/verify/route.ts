import { verifyMfa } from "@/lib/bcms-api";
import { authError, authFailure, authJson, field, keepSignIn, openAuthRequest, readMfaToken } from "@/lib/bcms-api/sign-in-routes";

/** Finishes a sign-in with the code. The token it belongs to comes from this app's own cookie. */
export async function POST(request: Request) {
  const opened = await openAuthRequest(request);
  if (!opened.ok) return opened.response;
  const code = field(opened.body, "code", 10);
  if (!code || !/^\d{6}$/.test(code)) return authError(400, "BAD_REQUEST", "Enter the 6-digit code.");
  const mfaToken = await readMfaToken();
  if (!mfaToken) return authError(401, "MFA_EXPIRED", "Your sign-in has expired. Sign in again.");
  const result = await verifyMfa(opened.config, { mfaToken, code, ip: opened.ip });
  await keepSignIn(opened.config, result);
  return result.ok ? authJson({ user: result.user }) : authFailure(result);
}
