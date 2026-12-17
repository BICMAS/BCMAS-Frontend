import { setPassword } from "@/lib/bcms-api";
import { authError, authFailure, authJson, field, keepSignIn, openAuthRequest } from "@/lib/bcms-api/sign-in-routes";

/** Sets a new password with the token from the reset email. Signs the person in when BCMS's reply allows. */
export async function POST(request: Request) {
  const opened = await openAuthRequest(request);
  if (!opened.ok) return opened.response;
  const token = field(opened.body, "token", 2048);
  const password = typeof opened.body.password === "string" && opened.body.password.length <= 1024 ? opened.body.password : "";
  if (!token || !password) return authError(400, "BAD_REQUEST", "Enter the code from your email and a new password.");
  const result = await setPassword(opened.config, { token, password, ip: opened.ip }, fetch, "reset-password");
  if (!result.ok) return authFailure(result);
  if (result.session) await keepSignIn(opened.config, { ok: true, ...result.session });
  return authJson({ user: result.session?.user ?? null });
}
