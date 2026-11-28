import { cookies } from "next/headers";

import { bcmsApiConfig, getCurrentUser } from "@/lib/bcms-api";

const noStore = { "cache-control": "no-store" };

/** The signed-in person, from the backend's /auth/me. An ended session also loses its cookie. */
export async function GET() {
  const config = bcmsApiConfig();
  if (!config.baseUrl) {
    return Response.json({ error: { code: "NOT_CONFIGURED", message: "Sign-in is not connected to BCMS." } }, { status: 404, headers: noStore });
  }
  const store = await cookies();
  const token = store.get(config.sessionCookie)?.value;
  if (!token) return Response.json({ error: { code: "SIGNED_OUT", message: "Please sign in." } }, { status: 401, headers: noStore });
  const result = await getCurrentUser(config, token);
  if (result.ok) return Response.json({ user: result.user }, { headers: noStore });
  if (result.status === 401) {
    store.delete(config.sessionCookie);
    return Response.json({ error: { code: "SESSION_ENDED", message: "Your session has ended. Please sign in again." } }, { status: 401, headers: noStore });
  }
  return Response.json({ error: { code: "UNAVAILABLE", message: "BCMS is unavailable right now." } }, { status: 502, headers: noStore });
}
