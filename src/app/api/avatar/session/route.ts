import { cookies } from "next/headers";
import { connection } from "next/server";

import { avatarConfig, bcmsCoachSpeech, coachConfig, createAvatarSession, isSameOrigin, offersCoachChoice, sessionRequest, sessionSeconds, takeAllowance, VOICE_LABEL } from "@/lib/avatar";
import { bcmsApiConfig } from "@/lib/bcms-api";

const noStore = { headers: { "cache-control": "no-store" } };

/** Whether the video avatar can be offered: to the coach, or with ?purpose=interview to the interviewer. */
export async function GET(request?: Request) {
  await connection();
  const interview = request ? new URL(request.url).searchParams.get("purpose") === "interview" : false;
  const bcms = interview ? null : bcmsCoachSpeech();
  if (bcms) return Response.json({ available: true, provider: "heygen", voice: VOICE_LABEL[bcms.provider], coachChoice: false }, noStore);
  const config = avatarConfig();
  return Response.json(
    {
      available: config !== null,
      provider: config?.provider ?? null,
      voice: config ? VOICE_LABEL[config.speech.provider] : null,
      coachChoice: offersCoachChoice(),
    },
    noStore,
  );
}

/**
 * A short-lived session token from the avatar provider (Simli or HeyGen). The API key never leaves the server.
 * Body (optional): { purpose: "interview", minutes } asks for a session long enough for the interview;
 * { purpose: "coach", coach: "female" | "male" } asks for that coach's face.
 */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return Response.json({ error: "forbidden" }, { status: 403 });
  const wanted = sessionRequest(await request.json().catch(() => null));
  if (wanted.purpose === "coach" && bcmsCoachSpeech()) return bcmsSession();
  const config = coachConfig(wanted.purpose === "coach" ? wanted.coach : undefined);
  if (!config) return Response.json({ error: "unavailable" }, { status: 404 });
  if (!takeAllowance("session")) return Response.json({ error: "limit" }, { status: 429 });
  try {
    const token = await createAvatarSession(config, sessionSeconds(wanted));
    return token ? Response.json({ token, provider: config.provider }, noStore) : Response.json({ error: "provider" }, { status: 502 });
  } catch {
    return Response.json({ error: "provider" }, { status: 502 });
  }
}

/** A coaching session from BCMS (`POST /avatar/sessions`), which checks the plan and counts the minutes. */
async function bcmsSession() {
  const bcms = bcmsApiConfig();
  const token = (await cookies()).get(bcms.sessionCookie)?.value;
  if (!bcms.baseUrl || !token) return Response.json({ error: "signed_out" }, { status: 401 });
  try {
    const response = await fetch(`${bcms.baseUrl}/api/v1/avatar/sessions`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ purpose: "coach" }),
      signal: AbortSignal.timeout(30_000),
      cache: "no-store",
    });
    const body = (await response.json().catch(() => null)) as { token?: unknown; error?: { code?: unknown } } | null;
    if (response.ok && typeof body?.token === "string") return Response.json({ token: body.token, provider: "heygen" }, noStore);
    if (body?.error?.code === "AVATAR_ALLOWANCE_USED") return Response.json({ error: "allowance" }, { status: 429 });
    if (body?.error?.code === "FEATURE_NOT_ENABLED") return Response.json({ error: "plan" }, { status: 403 });
    if (response.status === 429) return Response.json({ error: "limit" }, { status: 429 });
    return Response.json({ error: response.status === 401 ? "signed_out" : "provider" }, { status: response.status === 401 ? 401 : 502 });
  } catch {
    return Response.json({ error: "provider" }, { status: 502 });
  }
}
