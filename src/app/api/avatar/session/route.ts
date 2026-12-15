import { connection } from "next/server";

import { avatarConfig, coachConfig, createAvatarSession, isSameOrigin, offersCoachChoice, sessionRequest, sessionSeconds, takeAllowance, VOICE_LABEL } from "@/lib/avatar";

const noStore = { headers: { "cache-control": "no-store" } };

/** Whether the video coach can be offered. */
export async function GET() {
  await connection();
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
