import { resendMfa } from "@/lib/bcms-api";
import { authError, authFailure, keepMfaToken, openAuthRequest, readMfaToken } from "@/lib/bcms-api/sign-in-routes";

/** Sends the code again. */
export async function POST(request: Request) {
  const opened = await openAuthRequest(request);
  if (!opened.ok) return opened.response;
  const mfaToken = await readMfaToken();
  if (!mfaToken) return authError(401, "MFA_EXPIRED", "Your sign-in has expired. Sign in again.");
  const result = await resendMfa(opened.config, { mfaToken, ip: opened.ip });
  if (!result.ok) return authFailure(result);
  if (result.mfaToken !== mfaToken) await keepMfaToken(opened.config, result.mfaToken);
  return new Response(null, { status: 204 });
}
