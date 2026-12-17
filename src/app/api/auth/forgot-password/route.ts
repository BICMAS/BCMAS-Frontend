import { forgotPassword } from "@/lib/bcms-api";
import { authError, authFailure, field, openAuthRequest } from "@/lib/bcms-api/sign-in-routes";

/** Asks BCMS to email a reset token. The answer never says whether the email has an account. */
export async function POST(request: Request) {
  const opened = await openAuthRequest(request);
  if (!opened.ok) return opened.response;
  const email = field(opened.body, "email", 320);
  if (!email) return authError(400, "BAD_REQUEST", "Enter your work email.");
  const result = await forgotPassword(opened.config, { email, ip: opened.ip });
  return result.ok ? new Response(null, { status: 204 }) : authFailure(result);
}
