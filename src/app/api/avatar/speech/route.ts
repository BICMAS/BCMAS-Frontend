import { avatarCaller } from "@/lib/avatar/caller";
import { bcmsCoachSpeech, coachConfig, coachFrom, isSameOrigin, MAX_SPEECH_CHARS, synthesise, takeAllowance } from "@/lib/avatar";

/** Speaks a coach reply: text in (and the chosen coach, if any), PCM out (streamed). The text is not stored or logged. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return Response.json({ error: "forbidden" }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { text?: unknown; coach?: unknown } | null;
  // BCMS sessions: the chosen coach's voice when BCMS offers the choice, at the provider's sample rate.
  const coach = coachFrom(body?.coach);
  const speech = bcmsCoachSpeech(process.env, coach) ?? coachConfig(coach)?.speech;
  if (!speech) return Response.json({ error: "unavailable" }, { status: 404 });
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text || text.length > MAX_SPEECH_CHARS) return Response.json({ error: "text" }, { status: 400 });
  const caller = await avatarCaller("speech");
  if (!caller.ok) return caller.response;
  if (!takeAllowance("speech", Date.now(), caller.id)) return Response.json({ error: "limit" }, { status: 429 });
  try {
    const audio = await synthesise(speech, text, request.signal);
    if (!audio) return Response.json({ error: "provider" }, { status: 502 });
    return new Response(audio, { headers: { "content-type": "application/octet-stream", "cache-control": "no-store" } });
  } catch (error) {
    // The person interrupting the coach is not a failure; a timeout or a network error is.
    if (!request.signal.aborted) console.warn("voice service failed", { provider: speech.provider, error: error instanceof Error ? error.name : "unknown" });
    return Response.json({ error: "provider" }, { status: 502 });
  }
}
