import { cookies } from "next/headers";

import { bcmsApiConfig, isSameOrigin, signOut } from "@/lib/bcms-api";

/** Ends the session in BCMS (`POST /api/v1/auth/logout`) and removes its cookie. The cookie goes even when BCMS cannot answer. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return Response.json({ error: { code: "FORBIDDEN", message: "Not allowed." } }, { status: 403 });
  const config = bcmsApiConfig();
  const store = await cookies();
  const token = store.get(config.sessionCookie)?.value;
  store.delete(config.sessionCookie);
  if (token) await signOut(config, token);
  return new Response(null, { status: 204 });
}
