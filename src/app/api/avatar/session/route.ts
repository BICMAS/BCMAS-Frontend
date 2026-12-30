import { cookies } from "next/headers";
import { connection } from "next/server";

import { avatarConfig, bcmsCoachChoice, bcmsCoachSpeech, coachConfig, createAvatarSession, isSameOrigin, offersCoachChoice, sessionRequest, sessionSeconds, takeAllowance, VOICE_LABEL, type Coach } from "@/lib/avatar";
import { avatarCaller, hasSession } from "@/lib/avatar/caller";
import { bcmsApiConfig } from "@/lib/bcms-api";

const noStore = { headers: { "cache-control": "no-store" } };

/** Whether the video avatar can be offered: to the coach, or with ?purpose=interview to the interviewer. */
export async function GET(request?: Request) {
  await connection();
  const interview = request ? new URL(request.url).searchParams.get("purpose") === "interview" : false;
  const bcms = interview ? null : bcmsCoachSpeech();
  if (bcms) {
    return Response.json(
      { available: true, provider: process.env.AVATAR_PROVIDER, voice: VOICE_LABEL[bcms.provider], coachChoice: bcmsCoachChoice() },
      noStore,
    );
  }
  // In production only a signed-in person can start one (public candidate pages cannot).
  const config = (await hasSession()) ? avatarConfig() : null;
  return Response.json(
    {
      available: config !== null,
      provider: config?.provider ?? null,
      voice: config ? VOICE_LABEL[config.speech.provider] : null,
      coachChoice: config !== null && offersCoachChoice(),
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
  if (wanted.purpose === "coach" && bcmsCoachSpeech()) return bcmsSession(wanted.coach);
  const config = coachConfig(wanted.purpose === "coach" ? wanted.coach : undefined);
  if (!config) return Response.json({ error: "unavailable" }, { status: 404 });
  const caller = await avatarCaller(wanted.purpose);
  if (!caller.ok) return caller.response;
  if (!takeAllowance("session", Date.now(), caller.id)) return Response.json({ error: "limit" }, { status: 429 });
  try {
    const token = await createAvatarSession(config, sessionSeconds(wanted));
    return token ? Response.json({ token, provider: config.provider }, noStore) : Response.json({ error: "provider" }, { status: 502 });
  } catch {
    return Response.json({ error: "provider" }, { status: 502 });
  }
}

/**
 * A coaching session from BCMS (`POST /avatar/sessions`), which checks the plan, counts the minutes and
 * says which provider made it. The coach is sent only when this app offers the choice.
 */
async function bcmsSession(coach?: Coach) {
  const bcms = bcmsApiConfig();
  const token = (await cookies()).get(bcms.sessionCookie)?.value;
  if (!bcms.baseUrl || !token) return Response.json({ error: "signed_out" }, { status: 401 });
  try {
    const response = await fetch(`${bcms.baseUrl}/api/v1/avatar/sessions`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(coach && bcmsCoachChoice() ? { purpose: "coach", coach } : { purpose: "coach" }),
      signal: AbortSignal.timeout(30_000),
      cache: "no-store",
    });
    const body = (await response.json().catch(() => null)) as {
      token?: unknown;
      provider?: unknown;
      sessionId?: unknown;
      error?: { code?: unknown };
    } | null;
    // An older BCMS does not say, and it only made HeyGen sessions.
    const provider = body?.provider === "simli" ? "simli" : "heygen";
    // BCMS's own id for the session, so the browser can say when it stops (POST /avatar/sessions/:id/end).
    const sessionId = typeof body?.sessionId === "string" ? body.sessionId : undefined;
    if (response.ok && typeof body?.token === "string") return Response.json({ token: body.token, provider, sessionId }, noStore);
    if (body?.error?.code === "AVATAR_ALLOWANCE_USED") return Response.json({ error: "allowance" }, { status: 429 });
    if (body?.error?.code === "FEATURE_NOT_ENABLED") return Response.json({ error: "plan" }, { status: 403 });
    if (response.status === 429) return Response.json({ error: "limit" }, { status: 429 });
    return Response.json({ error: response.status === 401 ? "signed_out" : "provider" }, { status: response.status === 401 ? 401 : 502 });
  } catch {
    return Response.json({ error: "provider" }, { status: 502 });
  }
}
