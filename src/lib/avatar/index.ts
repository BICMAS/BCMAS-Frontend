/**
 * Server-only support for the video coach trial (a video avatar + a separate voice service).
 *
 * Flow: the AI service writes the coach's reply as before. The server turns it into speech with
 * ElevenLabs or Google, the browser passes that audio to the avatar provider (Simli or
 * HeyGen LiveAvatar), and the provider returns the talking video. The provider never sees the
 * employee's messages and never writes a reply. HeyGen runs in LITE mode for this reason.
 *
 * Settings (server only, in .env.local; never NEXT_PUBLIC_*):
 *   AVATAR_PROVIDER=simli or heygen        off when missing
 *   Simli:  SIMLI_API_KEY, SIMLI_FACE_ID (optional; a Simli preset face by default)
 *   HeyGen: LIVEAVATAR_API_KEY, LIVEAVATAR_AVATAR_ID, LIVEAVATAR_SANDBOX=true (free test sessions of
 *           about a minute with HeyGen's test avatar, which is then used whatever LIVEAVATAR_AVATAR_ID says)
 *   AVATAR_VOICE=elevenlabs or google. When missing: ElevenLabs if it has a key, otherwise Google.
 *   ELEVENLABS_API_KEY, ELEVENLABS_VOICE_ID (optional)
 *   GOOGLE_TTS_API_KEY, GOOGLE_TTS_VOICE (optional)
 *   Video for both the female and the male coach in AI coaching (optional): set the face and voice settings in use (SIMLI_FACE_ID or
 *     LIVEAVATAR_AVATAR_ID, and ELEVENLABS_VOICE_ID or GOOGLE_TTS_VOICE) with both _FEMALE and _MALE at
 *     the end. All four are needed. Interviews always use the settings without an ending.
 *
 * Signed in through BCMS, coaching sessions come from BCMS instead (see bcmsCoachSpeech): BCMS holds the
 * Simli or HeyGen key and the faces, checks the plan and counts each person's monthly minutes. Its
 * AVATAR_PROVIDER must match this app's, which sets the audio format. The provider keys and faces are
 * then only needed here for interviews; the voice settings stay here.
 *
 * Production: on only with live BCMS sign-in (NEXT_PUBLIC_AUTH_MODE=live and BCMS_API_URL), because both
 * services cost money per use. Every paid call is checked with BCMS and limited per person per hour
 * (see caller.ts).
 */

export type AvatarConfig =
  | { provider: "simli"; simliKey: string; faceId: string; speech: SpeechConfig }
  | { provider: "heygen"; apiKey: string; avatarId: string; sandbox: boolean; speech: SpeechConfig };

export type AvatarProvider = AvatarConfig["provider"];

/** Simli takes 16 kHz audio; HeyGen LiveAvatar takes 24 kHz. Always 16-bit mono PCM. */
export type SampleRate = 16_000 | 24_000;
export const SAMPLE_RATE: Record<AvatarProvider, SampleRate> = { simli: 16_000, heygen: 24_000 };

export type SpeechConfig = { sampleRate: SampleRate } & (
  | { provider: "elevenlabs"; key: string; voice: string }
  | { provider: "google"; key: string; voice: string }
);

/** Named on screen, so employees know who makes the voice. */
export const VOICE_LABEL = { elevenlabs: "ElevenLabs", google: "Google Cloud" } as const;

type Env = Record<string, string | undefined>;

/** Simli's documented default preset face. */
const DEFAULT_FACE = "14c60d62-6ebf-424d-b626-1f4f91c33b04";
/** HeyGen's sandbox avatar ("Wayne"), the only one sandbox sessions can use. */
export const HEYGEN_SANDBOX_AVATAR = "dd73ea75-1218-4ef3-92ce-606d5f7fbc0a";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** ElevenLabs' low-latency model, so the avatar starts speaking quickly. */
const ELEVENLABS_MODEL = "eleven_flash_v2_5";
/** ElevenLabs voices are chosen by id; this is the one its documentation uses. */
const DEFAULT_VOICE = { elevenlabs: "JBFqnCBsd6RMkjVDRZzb", google: "en-GB-Neural2-A" } as const;

export const MAX_SPEECH_CHARS = 2000;
/** Short sessions: we have not confirmed whether silence is billed. The coach's limit, and the fallback. */
export const MAX_SESSION_SECONDS = 600;
/** The longest interview session, whatever the planned length. */
export const MAX_INTERVIEW_SECONDS = 45 * 60;
/** Room for an interview that runs over its planned time. */
const INTERVIEW_EXTRA_MINUTES = 10;

/** The coaches an employee can choose between. */
export type Coach = "female" | "male";

export type SessionRequest = { purpose: "coach"; coach?: Coach } | { purpose: "interview"; minutes?: number };

/**
 * How long a session may last. An interview gets its planned minutes plus 10, up to 45 minutes,
 * so the video does not stop before the questions do.
 */
export function sessionSeconds(request: SessionRequest): number {
  if (request.purpose !== "interview") return MAX_SESSION_SECONDS;
  const planned = request.minutes ?? 15;
  return Math.min(MAX_INTERVIEW_SECONDS, (planned + INTERVIEW_EXTRA_MINUTES) * 60);
}

/** A known coach, or undefined. */
export function coachFrom(value: unknown): Coach | undefined {
  return value === "female" || value === "male" ? value : undefined;
}

/** Reads { purpose, minutes, coach } from a request body; anything else means the coach. */
export function sessionRequest(body: unknown): SessionRequest {
  const value = (body ?? {}) as { purpose?: unknown; minutes?: unknown; coach?: unknown };
  if (value.purpose !== "interview") return { purpose: "coach", coach: coachFrom(value.coach) };
  const minutes = value.minutes;
  return typeof minutes === "number" && Number.isInteger(minutes) && minutes > 0 && minutes <= 180
    ? { purpose: "interview", minutes }
    : { purpose: "interview" };
}
export const MAX_IDLE_SECONDS = 120;
const LIMIT_PER_HOUR = { session: 20, speech: 120 } as const;
/** Each person's share, so one person cannot use up the hour for everyone. */
const PERSON_LIMIT_PER_HOUR = { session: 6, speech: 60 } as const;

/** Production needs a session BCMS can confirm; without live sign-in nobody could be checked. */
function allowedHere(env: Env) {
  return env.NODE_ENV !== "production" || (env.NEXT_PUBLIC_AUTH_MODE === "live" && Boolean(env.BCMS_API_URL));
}

/** Null when the trial is off or a setting is missing or malformed. */
export function avatarConfig(env: Env = process.env): AvatarConfig | null {
  if (!allowedHere(env)) return null;
  const provider = env.AVATAR_PROVIDER;
  if (provider !== "simli" && provider !== "heygen") return null;
  const speech = speechConfig(env, SAMPLE_RATE[provider]);
  if (!speech) return null;
  if (provider === "simli") {
    return env.SIMLI_API_KEY ? { provider, simliKey: env.SIMLI_API_KEY, faceId: env.SIMLI_FACE_ID || DEFAULT_FACE, speech } : null;
  }
  const sandbox = env.LIVEAVATAR_SANDBOX === "true";
  // Sandbox sessions only work with HeyGen's test avatar.
  const avatarId = sandbox ? HEYGEN_SANDBOX_AVATAR : env.LIVEAVATAR_AVATAR_ID;
  if (!env.LIVEAVATAR_API_KEY || !avatarId || !UUID.test(avatarId)) return null;
  return { provider, apiKey: env.LIVEAVATAR_API_KEY, avatarId, sandbox, speech };
}

/**
 * The coach's voice when BCMS starts the video session itself: signed in through BCMS
 * (NEXT_PUBLIC_AUTH_MODE=live) with Simli or HeyGen. BCMS holds the provider's key and faces, checks the
 * organisation's plan and counts each person's monthly minutes, so this app only needs the voice
 * settings. With `coach`, that coach's own voice when the choice is offered (see bcmsCoachChoice).
 * Null otherwise.
 */
export function bcmsCoachSpeech(env: Env = process.env, coach?: Coach): SpeechConfig | null {
  const provider = env.AVATAR_PROVIDER;
  if (env.NEXT_PUBLIC_AUTH_MODE !== "live" || (provider !== "heygen" && provider !== "simli") || !env.BCMS_API_URL) return null;
  const base = speechConfig(env, SAMPLE_RATE[provider]);
  return base && coach && bcmsCoachChoice(env) ? ownSpeech(base, coach, env) : base;
}

/**
 * Whether BCMS coaching offers the female and the male coach: only with Simli, whose faces BCMS picks
 * by the coach (SIMLI_FACE_ID_FEMALE and _MALE there), and with a voice for each coach here.
 */
export function bcmsCoachChoice(env: Env = process.env): boolean {
  if (env.AVATAR_PROVIDER !== "simli") return false;
  const base = bcmsCoachSpeech(env);
  return base !== null && ownSpeech(base, "female", env) !== null && ownSpeech(base, "male", env) !== null;
}

/** One coach's own voice (e.g. ELEVENLABS_VOICE_ID_FEMALE); null when it is missing or malformed. */
function ownSpeech(base: SpeechConfig, coach: Coach, env: Env): SpeechConfig | null {
  const setting = CHOICE_SETTING[base.provider];
  const own = env[`${setting}_${coach.toUpperCase()}`];
  return own ? speechConfig({ ...env, [setting]: own }, base.sampleRate) : null;
}

function speechConfig(env: Env, sampleRate: SampleRate): SpeechConfig | null {
  const provider = env.AVATAR_VOICE || (env.ELEVENLABS_API_KEY ? "elevenlabs" : "google");
  if (provider === "elevenlabs") {
    // The voice id becomes part of a URL, so accept only its known shape.
    const voice = env.ELEVENLABS_VOICE_ID || DEFAULT_VOICE.elevenlabs;
    return env.ELEVENLABS_API_KEY && /^[A-Za-z0-9]+$/.test(voice) ? { provider, key: env.ELEVENLABS_API_KEY, voice, sampleRate } : null;
  }
  if (provider !== "google") return null;
  const voice = env.GOOGLE_TTS_VOICE || DEFAULT_VOICE.google;
  return env.GOOGLE_TTS_API_KEY && /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z0-9-]+$/.test(voice)
    ? { provider, key: env.GOOGLE_TTS_API_KEY, voice, sampleRate }
    : null;
}

const CHOICE_SETTING = {
  simli: "SIMLI_FACE_ID",
  heygen: "LIVEAVATAR_AVATAR_ID",
  elevenlabs: "ELEVENLABS_VOICE_ID",
  google: "GOOGLE_TTS_VOICE",
} as const;

/** The settings with one coach's own face and voice; null when either is missing or malformed. */
function ownConfig(base: AvatarConfig, coach: Coach, env: Env): AvatarConfig | null {
  const face = CHOICE_SETTING[base.provider];
  const voice = CHOICE_SETTING[base.speech.provider];
  const ending = coach.toUpperCase();
  const [ownFace, ownVoice] = [env[`${face}_${ending}`], env[`${voice}_${ending}`]];
  return ownFace && ownVoice ? avatarConfig({ ...env, [face]: ownFace, [voice]: ownVoice }) : null;
}

/** Whether both the female and the male coach can appear on video: each needs a face and a voice. */
export function offersCoachChoice(env: Env = process.env): boolean {
  const base = avatarConfig(env);
  // HeyGen's sandbox has a single test avatar, so there is nothing to choose.
  if (!base || (base.provider === "heygen" && base.sandbox)) return false;
  return ownConfig(base, "female", env) !== null && ownConfig(base, "male", env) !== null;
}

/** The settings for the chosen coach, or the shared ones when there is no choice. */
export function coachConfig(coach: Coach | undefined, env: Env = process.env): AvatarConfig | null {
  const base = avatarConfig(env);
  return base && coach && offersCoachChoice(env) ? ownConfig(base, coach, env) : base;
}

/** Only pages of this app may call the paid routes. */
export function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

const used: Record<keyof typeof LIMIT_PER_HOUR, number[]> = { session: [], speech: [] };
const usedBy: Record<keyof typeof LIMIT_PER_HOUR, Map<string, number[]>> = { session: new Map(), speech: new Map() };

/**
 * A cap per hour, overall and for each person (`who`), kept in memory per server. On Vercel each
 * server instance counts on its own, so treat it as a brake, not an exact quota.
 */
export function takeAllowance(kind: keyof typeof LIMIT_PER_HOUR, now = Date.now(), who = "local") {
  const recent = (times: number[]) => times.filter((t) => now - t < 3_600_000);
  used[kind] = recent(used[kind]);
  for (const [id, times] of usedBy[kind]) if (!recent(times).length) usedBy[kind].delete(id);
  const mine = recent(usedBy[kind].get(who) ?? []);
  if (used[kind].length >= LIMIT_PER_HOUR[kind] || mine.length >= PERSON_LIMIT_PER_HOUR[kind]) return false;
  used[kind].push(now);
  usedBy[kind].set(who, [...mine, now]);
  return true;
}

/** Test helper. */
export function resetAllowance() {
  used.session = [];
  used.speech = [];
  usedBy.session.clear();
  usedBy.speech.clear();
}

/**
 * A short-lived token for one avatar session, from whichever provider is set. A provider may cap the
 * length by plan (HeyGen does, without publishing the caps), so a refused longer session is asked for
 * once more at the standard length: a shorter video is better than none.
 */
export async function createAvatarSession(
  config: AvatarConfig,
  seconds: number = MAX_SESSION_SECONDS,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const create = (length: number) =>
    config.provider === "simli" ? createSimliSession(config, fetchImpl, length) : createHeygenSession(config, fetchImpl, length);
  const token = await create(seconds);
  return token === null && seconds > MAX_SESSION_SECONDS ? create(MAX_SESSION_SECONDS) : token;
}

export async function createSimliSession(
  config: Extract<AvatarConfig, { provider: "simli" }>,
  fetchImpl: typeof fetch = fetch,
  seconds: number = MAX_SESSION_SECONDS,
): Promise<string | null> {
  const response = await fetchImpl("https://api.simli.ai/compose/token", {
    method: "POST",
    headers: { "x-simli-api-key": config.simliKey, "content-type": "application/json" },
    body: JSON.stringify({
      faceId: config.faceId,
      handleSilence: true,
      maxSessionLength: seconds,
      maxIdleTime: MAX_IDLE_SECONDS,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) return null;
  const body = (await response.json()) as { session_token?: unknown };
  return typeof body.session_token === "string" ? body.session_token : null;
}

/**
 * A HeyGen LiveAvatar session token, in LITE mode: HeyGen only animates the avatar, with audio we send.
 * The browser starts the session with it (it can start only this one session); the API key stays here.
 */
export async function createHeygenSession(
  config: Extract<AvatarConfig, { provider: "heygen" }>,
  fetchImpl: typeof fetch = fetch,
  seconds: number = MAX_SESSION_SECONDS,
): Promise<string | null> {
  const response = await fetchImpl("https://api.liveavatar.com/v1/sessions/token", {
    method: "POST",
    headers: { "x-api-key": config.apiKey, "content-type": "application/json" },
    body: JSON.stringify({ mode: "LITE", avatar_id: config.avatarId, is_sandbox: config.sandbox, max_session_duration: seconds }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) return null;
  const body = (await response.json()) as { data?: { session_token?: unknown } | null };
  return typeof body.data?.session_token === "string" ? body.data.session_token : null;
}

/** Speech as raw 16-bit mono PCM at the avatar provider's sample rate (config.sampleRate). */
export function synthesise(
  config: SpeechConfig,
  text: string,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<ReadableStream<Uint8Array> | null> {
  return config.provider === "elevenlabs" ? elevenLabsSpeech(config, text, signal, fetchImpl) : googleSpeech(config, text, signal, fetchImpl);
}

const timeLimit = (signal?: AbortSignal) =>
  signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000);

async function elevenLabsSpeech(config: Extract<SpeechConfig, { provider: "elevenlabs" }>, text: string, signal: AbortSignal | undefined, fetchImpl: typeof fetch) {
  const response = await fetchImpl(`https://api.elevenlabs.io/v1/text-to-speech/${config.voice}/stream?output_format=pcm_${config.sampleRate}`, {
    method: "POST",
    headers: { "xi-api-key": config.key, "content-type": "application/json" },
    body: JSON.stringify({ text, model_id: ELEVENLABS_MODEL }),
    signal: timeLimit(signal),
  });
  if (response.ok) return response.body;
  await logRefusal("elevenlabs", response);
  return null;
}

/**
 * Records why a voice service refused: its HTTP status and short error code (e.g. quota_exceeded),
 * read from the reply. Never the spoken text, the provider's message or the key.
 */
export async function logRefusal(provider: SpeechConfig["provider"], response: Response): Promise<void> {
  const body = (await response.json().catch(() => null)) as { detail?: unknown; error?: unknown } | null;
  // ElevenLabs: { detail: { status | code } }. Google: { error: { status } }.
  const detail = (body?.detail ?? body?.error ?? null) as { status?: unknown; code?: unknown } | null;
  const code = [detail?.code, detail?.status].find((v): v is string => typeof v === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(v));
  console.warn("voice service refused", { provider, status: response.status, code: code ?? null });
}

const PIECE_CHARS = 300;

/** Sentences grouped into short pieces, so speech starts before the whole reply is ready. */
export function splitForSpeech(text: string): string[] {
  const sentences = text.replace(/\s+/g, " ").trim().match(/[^.!?]+(?:[.!?]+["')\]]*|$)\s*/g) ?? [];
  const pieces: string[] = [];
  for (const sentence of sentences) {
    const last = pieces.at(-1);
    // The first sentence goes alone, for the quickest start.
    if (last !== undefined && pieces.length > 1 && last.length + sentence.length <= PIECE_CHARS) pieces[pieces.length - 1] = last + sentence;
    else pieces.push(sentence);
  }
  return pieces.map((p) => p.trim()).filter(Boolean);
}

/** The samples inside a WAV file (Google adds a header to LINEAR16 audio). */
export function wavSamples(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 12 || tag(0) !== "RIFF") return bytes;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const size = view.getUint32(at + 4, true);
    if (tag(at) === "data") return bytes.subarray(at + 8, Math.min(bytes.length, at + 8 + size));
    at += 8 + size + (size % 2);
  }
  return new Uint8Array(0);
}

async function googlePiece(config: Extract<SpeechConfig, { provider: "google" }>, text: string, signal: AbortSignal | undefined, fetchImpl: typeof fetch) {
  const response = await fetchImpl("https://texttospeech.googleapis.com/v1/text:synthesize", {
    method: "POST",
    headers: { "x-goog-api-key": config.key, "content-type": "application/json" },
    body: JSON.stringify({
      input: { text },
      voice: { languageCode: config.voice.split("-").slice(0, 2).join("-"), name: config.voice },
      audioConfig: { audioEncoding: "LINEAR16", sampleRateHertz: config.sampleRate },
    }),
    signal: timeLimit(signal),
  });
  if (!response.ok) {
    await logRefusal("google", response);
    return null;
  }
  const body = (await response.json()) as { audioContent?: unknown };
  if (typeof body.audioContent !== "string") return null;
  const samples = wavSamples(new Uint8Array(Buffer.from(body.audioContent, "base64")));
  return samples.length ? samples : null;
}

async function googleSpeech(config: Extract<SpeechConfig, { provider: "google" }>, text: string, signal: AbortSignal | undefined, fetchImpl: typeof fetch) {
  const pieces = splitForSpeech(text);
  const first = pieces.length ? await googlePiece(config, pieces[0]!, signal, fetchImpl) : null;
  if (!first) return null;
  let next = 1;
  let cancelled = false;
  return new ReadableStream<Uint8Array>({
    start: (controller) => controller.enqueue(first),
    async pull(controller) {
      if (next >= pieces.length) return controller.close();
      try {
        const piece = await googlePiece(config, pieces[next++]!, signal, fetchImpl);
        if (cancelled) return;
        // Keep what was already spoken when a later piece fails; the text is on screen.
        if (piece) controller.enqueue(piece);
        else controller.close();
      } catch {
        if (!cancelled) controller.close();
      }
    },
    cancel: () => {
      cancelled = true;
    },
  });
}
