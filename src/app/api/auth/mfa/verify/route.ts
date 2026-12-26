import { verifyMfa } from "@/lib/bcms-api";
import { authError, authFailure, authJson, field, keepSignIn, openAuthRequest, readMfaToken } from "@/lib/bcms-api/sign-in-routes";

/**
 * Finishes a sign-in with the emailed code, or one of the person's backup codes (XXXX-XXXX-XXXX).
 * The token it belongs to comes from this app's own cookie.
 */
export async function POST(request: Request) {
  const opened = await openAuthRequest(request);
  if (!opened.ok) return opened.response;
  const typed = field(opened.body, "backupCode", 40);
  const backupCode = typed?.replace(/[\s-]/g, "").toUpperCase() ?? null;
  const code = backupCode ? null : field(opened.body, "code", 10);
  if (backupCode !== null && !/^[A-Z0-9]{12}$/.test(backupCode)) return authError(400, "BAD_REQUEST", "A backup code is 12 letters and numbers.");
  if (backupCode === null && (!code || !/^\d{6}$/.test(code))) return authError(400, "BAD_REQUEST", "Enter the 6-digit code.");
  const mfaToken = await readMfaToken();
  if (!mfaToken) return authError(401, "MFA_EXPIRED", "Your sign-in has expired. Sign in again.");
  const result = await verifyMfa(opened.config, backupCode ? { mfaToken, backupCode, ip: opened.ip } : { mfaToken, code: code!, ip: opened.ip });
  await keepSignIn(opened.config, result);
  return result.ok ? authJson({ user: result.user }) : authFailure(result);
}
