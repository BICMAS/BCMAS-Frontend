import { cookies } from "next/headers";

import { startMicrosoft } from "@/lib/bcms-api";
import { safeNextPath } from "@/lib/bcms-api/public-paths";
import { authError, authFailure, authJson, field, openAuthRequest } from "@/lib/bcms-api/sign-in-routes";
import { MICROSOFT_COOKIE } from "@/lib/bcms-api/microsoft-cookie";

/** Where to sign in with Microsoft. The `state` stays in this browser's cookie, so only this browser can finish the sign-in. */
export async function POST(request: Request) {
  const opened = await openAuthRequest(request);
  if (!opened.ok) return opened.response;
  const email = field(opened.body, "email", 320);
  if (!email) return authError(400, "BAD_REQUEST", "Enter your work email first.");
  const result = await startMicrosoft(opened.config, { email, ip: opened.ip });
  if (!result.ok) return authFailure(result);
  const next = safeNextPath(field(opened.body, "next", 2000));
  (await cookies()).set(MICROSOFT_COOKIE, JSON.stringify({ state: result.state, next }), {
    httpOnly: true,
    secure: opened.config.production,
    sameSite: "lax",
    path: "/auth/microsoft",
    maxAge: 15 * 60,
  });
  return authJson({ url: result.url });
}
