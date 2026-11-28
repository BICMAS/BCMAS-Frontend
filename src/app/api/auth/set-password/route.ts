import { cookies } from "next/headers";

import { bcmsApiConfig, clientIp, isSameOrigin, setPassword } from "@/lib/bcms-api";

const noStore = { "cache-control": "no-store" };

/** Sets the person's first password from their invitation. Signs them in when the backend's reply allows. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return Response.json({ error: { code: "FORBIDDEN", message: "Not allowed." } }, { status: 403 });
  const config = bcmsApiConfig();
  if (!config.baseUrl) {
    return Response.json({ error: { code: "NOT_CONFIGURED", message: "Account setup is not connected to BCMS." } }, { status: 404 });
  }
  const body = (await request.json().catch(() => null)) as { token?: unknown; password?: unknown } | null;
  const token = typeof body?.token === "string" ? body.token.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!token || !password || token.length > 2048 || password.length > 1024) {
    return Response.json({ error: { code: "BAD_REQUEST", message: "Enter your code and a new password." } }, { status: 400 });
  }

  const result = await setPassword(config, { token, password, ip: clientIp(request) });
  if (!result.ok) {
    const headers: Record<string, string> = { ...noStore };
    if (result.retryAfterSeconds) headers["retry-after"] = String(result.retryAfterSeconds);
    return Response.json({ error: { code: result.code, message: result.message, fields: result.fields } }, { status: result.status, headers });
  }
  if (result.session) {
    const store = await cookies();
    store.set(config.sessionCookie, result.session.token, {
      httpOnly: true,
      secure: config.production,
      sameSite: "lax",
      path: "/",
      maxAge: result.session.maxAgeSeconds,
    });
  }
  return Response.json({ user: result.session?.user ?? null }, { headers: noStore });
}
