// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => {} }));

import { GET as availability, POST as startSession } from "@/app/api/avatar/session/route";
import { POST as speak } from "@/app/api/avatar/speech/route";

import { avatarConfig, coachConfig, createAvatarSession, createHeygenSession, createSimliSession, HEYGEN_SANDBOX_AVATAR, isSameOrigin, offersCoachChoice, sessionRequest, sessionSeconds, resetAllowance, splitForSpeech, synthesise, takeAllowance, wavSamples } from "./index";

const ENV = { NODE_ENV: "development", AVATAR_PROVIDER: "simli", SIMLI_API_KEY: "simli-secret", AVATAR_VOICE: "google", GOOGLE_TTS_API_KEY: "google-secret" };
const ELEVENLABS = { ...ENV, AVATAR_VOICE: undefined, ELEVENLABS_API_KEY: "elevenlabs-secret" };
const AVATAR_ID = "0c1d2e3f-4a5b-4c6d-8e7f-901234567890";
const HEYGEN = { ...ENV, AVATAR_PROVIDER: "heygen", SIMLI_API_KEY: undefined, LIVEAVATAR_API_KEY: "heygen-secret", LIVEAVATAR_AVATAR_ID: AVATAR_ID };

/** A minimal WAV file around the given samples. */
function wav(samples: number[]) {
  const out = Buffer.alloc(44 + samples.length);
  out.write("RIFF", 0);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.write("data", 36);
  out.writeUInt32LE(samples.length, 40);
  Buffer.from(samples).copy(out, 44);
  return out;
}
const request = (path: string, body?: unknown, origin = "http://app") =>
  new Request(`http://app${path}`, {
    method: "POST",
    headers: { origin, host: "app", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  resetAllowance();
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Avatar settings", () => {
  it("is off in production without live sign-in, without a provider, or with missing or odd settings", () => {
    expect(avatarConfig(ENV)).toMatchObject({ speech: { provider: "google", voice: "en-GB-Neural2-A" } });
    expect(avatarConfig({ ...ENV, AVATAR_VOICE: "other" })).toBeNull();
    expect(avatarConfig({ ...ENV, AVATAR_VOICE: undefined })).toMatchObject({ speech: { provider: "google" } });
    expect(avatarConfig({ ...ENV, GOOGLE_TTS_VOICE: "x" })).toBeNull();
    expect(avatarConfig(ELEVENLABS)).toMatchObject({ speech: { provider: "elevenlabs", voice: "JBFqnCBsd6RMkjVDRZzb" } });
    expect(avatarConfig({ ...ELEVENLABS, AVATAR_VOICE: "google" })).toMatchObject({ speech: { provider: "google" } });
    expect(avatarConfig({ ...ELEVENLABS, ELEVENLABS_VOICE_ID: "abc123XYZ" })).toMatchObject({ speech: { voice: "abc123XYZ" } });
    expect(avatarConfig({ ...ELEVENLABS, ELEVENLABS_VOICE_ID: "../voices?x=y" })).toBeNull();
    expect(avatarConfig({ ...ELEVENLABS, AVATAR_VOICE: "elevenlabs", ELEVENLABS_API_KEY: "" })).toBeNull();
    expect(avatarConfig({ ...ENV, GOOGLE_TTS_API_KEY: "" })).toBeNull();
    expect(avatarConfig({ ...ENV, NODE_ENV: "production" })).toBeNull();
    expect(avatarConfig({ ...ENV, NODE_ENV: "production", NEXT_PUBLIC_AUTH_MODE: "live" })).toBeNull();
    expect(avatarConfig({ ...ENV, NODE_ENV: "production", NEXT_PUBLIC_AUTH_MODE: "live", BCMS_API_URL: "https://api.example" })).toMatchObject({ provider: "simli" });
    expect(avatarConfig({ ...ENV, AVATAR_PROVIDER: undefined })).toBeNull();
    expect(avatarConfig({ ...ENV, SIMLI_API_KEY: "" })).toBeNull();
  });

  it("accepts only this app's own pages", () => {
    expect(isSameOrigin(request("/x"))).toBe(true);
    expect(isSameOrigin(request("/x", undefined, "http://evil"))).toBe(false);
    expect(isSameOrigin(new Request("http://app/x"))).toBe(false);
  });
});

describe("Providers", () => {
  it("asks Simli for a short session", async () => {
    const config = avatarConfig(ENV)!;
    if (config.provider !== "simli") throw new Error("expected Simli");
    const simli = vi.fn(async () => Response.json({ session_token: "t1" }));
    expect(await createSimliSession(config, simli as unknown as typeof fetch)).toBe("t1");
    const [url, init] = simli.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.simli.ai/compose/token");
    expect(JSON.parse(String(init.body))).toMatchObject({ maxSessionLength: 600, maxIdleTime: 120 });
  });
});

describe("HeyGen LiveAvatar", () => {
  it("needs a key and an avatar id, uses the test avatar in sandbox, and wants 24 kHz audio", () => {
    expect(avatarConfig(HEYGEN)).toMatchObject({ provider: "heygen", avatarId: AVATAR_ID, sandbox: false, speech: { provider: "google", sampleRate: 24_000 } });
    expect(avatarConfig(ENV)).toMatchObject({ provider: "simli", speech: { sampleRate: 16_000 } });
    expect(avatarConfig({ ...HEYGEN, LIVEAVATAR_SANDBOX: "true" })).toMatchObject({ avatarId: HEYGEN_SANDBOX_AVATAR, sandbox: true });
    expect(avatarConfig({ ...HEYGEN, LIVEAVATAR_SANDBOX: "true", LIVEAVATAR_AVATAR_ID: undefined })).toMatchObject({ sandbox: true });
    expect(avatarConfig({ ...HEYGEN, LIVEAVATAR_API_KEY: "" })).toBeNull();
    expect(avatarConfig({ ...HEYGEN, LIVEAVATAR_AVATAR_ID: undefined })).toBeNull();
    expect(avatarConfig({ ...HEYGEN, LIVEAVATAR_AVATAR_ID: "../sessions" })).toBeNull();
    expect(avatarConfig({ ...HEYGEN, NODE_ENV: "production" })).toBeNull();
    expect(avatarConfig({ ...HEYGEN, AVATAR_PROVIDER: "other" })).toBeNull();
  });

  it("asks for a short LITE session with the key in a header, and returns only the token", async () => {
    const config = avatarConfig(HEYGEN)!;
    if (config.provider !== "heygen") throw new Error("expected HeyGen");
    const heygen = vi.fn(async () => Response.json({ code: 100, data: { session_id: "s1", session_token: "t1" }, message: "ok" }));
    expect(await createHeygenSession(config, heygen as unknown as typeof fetch)).toBe("t1");
    const [url, init] = heygen.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.liveavatar.com/v1/sessions/token");
    expect(new Headers(init.headers).get("x-api-key")).toBe("heygen-secret");
    expect(JSON.parse(String(init.body))).toEqual({ mode: "LITE", avatar_id: AVATAR_ID, is_sandbox: false, max_session_duration: 600 });
    const refused = vi.fn(async () => Response.json({ code: 401, data: null, message: "bad key" }, { status: 401 }));
    expect(await createHeygenSession(config, refused as unknown as typeof fetch)).toBeNull();
    const empty = vi.fn(async () => Response.json({ code: 100, data: null, message: "ok" }));
    expect(await createHeygenSession(config, empty as unknown as typeof fetch)).toBeNull();
  });

  it("makes every voice at 24 kHz", async () => {
    const elevenlabs = vi.fn(async () => new Response(new Uint8Array([1, 1])));
    await synthesise(avatarConfig({ ...HEYGEN, AVATAR_VOICE: "elevenlabs", ELEVENLABS_API_KEY: "e" })!.speech, "Hi", undefined, elevenlabs as unknown as typeof fetch);
    expect(new URL((elevenlabs.mock.calls[0] as unknown as [string])[0]).searchParams.get("output_format")).toBe("pcm_24000");
    const google = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(String(init.body)).audioConfig.sampleRateHertz).toBe(24_000);
      return Response.json({ audioContent: Buffer.from([2, 2]).toString("base64") });
    });
    await synthesise(avatarConfig(HEYGEN)!.speech, "Hi.", undefined, google as unknown as typeof fetch);
    expect(google).toHaveBeenCalled();
  });

  it("hands out a HeyGen token through the same route, never the key", async () => {
    for (const [k, v] of Object.entries(HEYGEN)) vi.stubEnv(k, v ?? "");
    expect(await (await availability()).json()).toEqual({ available: true, provider: "heygen", voice: "Google Cloud", coachChoice: false });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ code: 100, data: { session_id: "s", session_token: "t2" } })));
    const text = await (await startSession(request("/api/avatar/session"))).text();
    expect(JSON.parse(text)).toEqual({ token: "t2", provider: "heygen" });
    expect(text).not.toContain("secret");
  });
});

describe("Session length", () => {
  it("gives the coach 10 minutes, and an interview its planned time plus 10, up to 45", () => {
    expect(sessionSeconds({ purpose: "coach" })).toBe(600);
    expect(sessionSeconds({ purpose: "interview", minutes: 15 })).toBe(1500);
    expect(sessionSeconds({ purpose: "interview", minutes: 20 })).toBe(1800);
    expect(sessionSeconds({ purpose: "interview" })).toBe(1500);
    expect(sessionSeconds({ purpose: "interview", minutes: 1 })).toBe(660);
    expect(sessionSeconds({ purpose: "interview", minutes: 90 })).toBe(2700);
  });

  it("reads only a known purpose and a whole number of minutes from the request", () => {
    expect(sessionRequest(null)).toEqual({ purpose: "coach" });
    expect(sessionRequest({ purpose: "party", minutes: 30 })).toEqual({ purpose: "coach" });
    expect(sessionRequest({ purpose: "interview", minutes: 20 })).toEqual({ purpose: "interview", minutes: 20 });
    expect(sessionRequest({ purpose: "interview", minutes: "20" })).toEqual({ purpose: "interview" });
    expect(sessionRequest({ purpose: "interview", minutes: 2.5 })).toEqual({ purpose: "interview" });
    expect(sessionRequest({ purpose: "interview", minutes: 999 })).toEqual({ purpose: "interview" });
  });

  it("asks HeyGen for an interview-length session through the route", async () => {
    for (const [k, v] of Object.entries(HEYGEN)) vi.stubEnv(k, v ?? "");
    const heygen = vi.fn(async () => Response.json({ code: 100, data: { session_id: "s", session_token: "t" } }));
    vi.stubGlobal("fetch", heygen);
    expect((await startSession(request("/api/avatar/session", { purpose: "interview", minutes: 20 }))).status).toBe(200);
    expect((await startSession(request("/api/avatar/session"))).status).toBe(200);
    const lengths = heygen.mock.calls.map((call) => JSON.parse(String((call as unknown as [string, RequestInit])[1].body)).max_session_duration);
    expect(lengths).toEqual([1800, 600]);
  });

  it("asks once more at 10 minutes when a longer session is refused, and never retries the coach", async () => {
    const config = avatarConfig(HEYGEN)!;
    const lengths: number[] = [];
    const capped = vi.fn(async (_url: string, init: RequestInit) => {
      const length = JSON.parse(String(init.body)).max_session_duration as number;
      lengths.push(length);
      return length > 600 ? Response.json({ code: 400, data: null, message: "over plan limit" }, { status: 400 }) : Response.json({ data: { session_token: "short" } });
    });
    expect(await createAvatarSession(config, 1800, capped as unknown as typeof fetch)).toBe("short");
    expect(lengths).toEqual([1800, 600]);
    const down = vi.fn(async () => new Response("down", { status: 503 }));
    expect(await createAvatarSession(config, 600, down as unknown as typeof fetch)).toBeNull();
    expect(down).toHaveBeenCalledTimes(1);
  });

  it("asks Simli for the same length", async () => {
    const config = avatarConfig(ENV)!;
    if (config.provider !== "simli") throw new Error("expected Simli");
    const simli = vi.fn(async () => Response.json({ session_token: "t" }));
    await createSimliSession(config, simli as unknown as typeof fetch, 1500);
    expect(JSON.parse(String((simli.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toMatchObject({ maxSessionLength: 1500 });
  });
});

describe("ElevenLabs voice", () => {
  it("streams 16 kHz samples and keeps the key in a header", async () => {
    const elevenlabs = vi.fn(async () => new Response(new Uint8Array([7, 7, 7, 7])));
    const stream = await synthesise(avatarConfig(ELEVENLABS)!.speech, "Hello", undefined, elevenlabs as unknown as typeof fetch);
    expect([...new Uint8Array(await new Response(stream).arrayBuffer())]).toEqual([7, 7, 7, 7]);
    const [url, init] = elevenlabs.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.elevenlabs.io/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb/stream?output_format=pcm_16000");
    expect(new Headers(init.headers).get("xi-api-key")).toBe("elevenlabs-secret");
    expect(JSON.parse(String(init.body))).toEqual({ text: "Hello", model_id: "eleven_flash_v2_5" });
  });

  it("returns nothing when ElevenLabs refuses", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const bad = vi.fn(async () => Response.json({ detail: "invalid key" }, { status: 401 }));
    expect(await synthesise(avatarConfig(ELEVENLABS)!.speech, "Hi", undefined, bad as unknown as typeof fetch)).toBeNull();
    expect(warn).toHaveBeenCalledWith("voice service refused", { provider: "elevenlabs", status: 401, code: null });
    warn.mockRestore();
  });

  it("records ElevenLabs's error code, but not its message, the text or the key", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const refusal = { detail: { status: "quota_exceeded", message: "This request exceeds your quota of 10000." } };
    const bad = vi.fn(async () => Response.json(refusal, { status: 401 }));
    await synthesise(avatarConfig(ELEVENLABS)!.speech, "A private reply", undefined, bad as unknown as typeof fetch);
    expect(warn).toHaveBeenCalledWith("voice service refused", { provider: "elevenlabs", status: 401, code: "quota_exceeded" });
    const logged = JSON.stringify(warn.mock.calls);
    for (const secret of ["quota of 10000", "A private reply", "elevenlabs-secret"]) expect(logged).not.toContain(secret);
    warn.mockRestore();
  });

  it("records the newer { detail: { code } } form", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const bad = vi.fn(async () => Response.json({ detail: { type: "auth", code: "missing_permissions", message: "x" } }, { status: 401 }));
    await synthesise(avatarConfig(ELEVENLABS)!.speech, "Hi", undefined, bad as unknown as typeof fetch);
    expect(warn).toHaveBeenCalledWith("voice service refused", { provider: "elevenlabs", status: 401, code: "missing_permissions" });
    warn.mockRestore();
  });
});

describe("Google voice", () => {
  it("splits a reply into sentences and keeps every word", () => {
    const text = "Well done. What went well? Tell me more about the risks, please!  And then?";
    const pieces = splitForSpeech(text);
    expect(pieces[0]).toBe("Well done.");
    expect(pieces.join(" ")).toBe(text.replace(/\s+/g, " "));
    expect(splitForSpeech("No full stop")).toEqual(["No full stop"]);
    expect(splitForSpeech("  ")).toEqual([]);
  });

  it("removes the WAV header", () => {
    expect([...wavSamples(new Uint8Array(wav([1, 2, 3, 4])))]).toEqual([1, 2, 3, 4]);
    expect([...wavSamples(new Uint8Array([9, 8]))]).toEqual([9, 8]);
  });

  it("asks for 16 kHz audio with the key in a header, and joins the pieces in order", async () => {
    const google = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe("https://texttospeech.googleapis.com/v1/text:synthesize");
      expect(new Headers(init.headers).get("x-goog-api-key")).toBe("google-secret");
      const body = JSON.parse(String(init.body));
      expect(body.audioConfig).toEqual({ audioEncoding: "LINEAR16", sampleRateHertz: 16000 });
      expect(body.voice).toEqual({ languageCode: "en-GB", name: "en-GB-Neural2-A" });
      const n = body.input.text.startsWith("One") ? 1 : 2;
      return Response.json({ audioContent: wav([n, n]).toString("base64") });
    });
    const stream = await synthesise(avatarConfig(ENV)!.speech, "One. Two.", undefined, google as unknown as typeof fetch);
    expect([...new Uint8Array(await new Response(stream).arrayBuffer())]).toEqual([1, 1, 2, 2]);
  });

  it("keeps the first part when a later part fails, and reports a first failure", async () => {
    let calls = 0;
    const flaky = vi.fn(async () => (++calls === 1 ? Response.json({ audioContent: wav([5, 5]).toString("base64") }) : new Response("no", { status: 500 })));
    const stream = await synthesise(avatarConfig(ENV)!.speech, "One. Two.", undefined, flaky as unknown as typeof fetch);
    expect([...new Uint8Array(await new Response(stream).arrayBuffer())]).toEqual([5, 5]);
    const bad = vi.fn(async () => new Response("API key google-secret invalid", { status: 400 }));
    expect(await synthesise(avatarConfig(ENV)!.speech, "One.", undefined, bad as unknown as typeof fetch)).toBeNull();
  });

  it("records Google's error status, but not its message", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const refusal = { error: { code: 403, status: "PERMISSION_DENIED", message: "API key google-secret not valid" } };
    const bad = vi.fn(async () => Response.json(refusal, { status: 403 }));
    expect(await synthesise(avatarConfig(ENV)!.speech, "One.", undefined, bad as unknown as typeof fetch)).toBeNull();
    expect(warn).toHaveBeenCalledWith("voice service refused", { provider: "google", status: 403, code: "PERMISSION_DENIED" });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("google-secret");
    warn.mockRestore();
  });
});

describe("Routes", () => {
  it("says who makes the voice, without keys", async () => {
    const response = await availability();
    expect(await response.json()).toEqual({ available: true, provider: "simli", voice: "Google Cloud", coachChoice: false });
  });

  it("returns only the session token, never a key", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ session_token: "t1" })));
    const response = await startSession(request("/api/avatar/session"));
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ token: "t1", provider: "simli" });
    expect(text).not.toContain("secret");
  });

  it("refuses other origins, production and provider errors", async () => {
    const provider = vi.fn(async () => new Response("bad key google-secret", { status: 401 }));
    vi.stubGlobal("fetch", provider);
    expect((await startSession(request("/api/avatar/session", undefined, "http://evil"))).status).toBe(403);
    expect((await speak(request("/api/avatar/speech", { text: "Hi" }, "http://evil"))).status).toBe(403);
    expect(provider).not.toHaveBeenCalled();
    const failed = await speak(request("/api/avatar/speech", { text: "Hi" }));
    expect(failed.status).toBe(502);
    expect(await failed.text()).not.toContain("secret");
    vi.stubEnv("NODE_ENV", "production");
    expect((await startSession(request("/api/avatar/session"))).status).toBe(404);
  });

  it("limits the text and the number of sessions", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ session_token: "t" })));
    expect((await speak(request("/api/avatar/speech", { text: "" }))).status).toBe(400);
    expect((await speak(request("/api/avatar/speech", { text: "x".repeat(2001) }))).status).toBe(400);
    for (let i = 0; i < 6; i += 1) expect((await startSession(request("/api/avatar/session"))).status).toBe(200);
    expect((await startSession(request("/api/avatar/session"))).status).toBe(429);
  });

  it("limits each person, and everyone together, per hour", () => {
    const now = 1_000_000;
    for (let i = 0; i < 6; i += 1) expect(takeAllowance("session", now, "ada")).toBe(true);
    expect(takeAllowance("session", now, "ada")).toBe(false);
    expect(takeAllowance("session", now + 3_600_000, "ada")).toBe(true);
    resetAllowance();
    for (let i = 0; i < 20; i += 1) expect(takeAllowance("session", now, `person-${i}`)).toBe(true);
    expect(takeAllowance("session", now, "someone-else")).toBe(false);
  });
});

describe("Choice of coach", () => {
  const CHOICE = {
    ...ELEVENLABS,
    SIMLI_FACE_ID_FEMALE: "face-f",
    SIMLI_FACE_ID_MALE: "face-m",
    ELEVENLABS_VOICE_ID_FEMALE: "voicef",
    ELEVENLABS_VOICE_ID_MALE: "voicem",
  };

  it("is offered only when both coaches have a face and a voice", () => {
    expect(offersCoachChoice(CHOICE)).toBe(true);
    expect(offersCoachChoice(ENV)).toBe(false);
    for (const missing of ["SIMLI_FACE_ID_FEMALE", "SIMLI_FACE_ID_MALE", "ELEVENLABS_VOICE_ID_FEMALE", "ELEVENLABS_VOICE_ID_MALE"]) {
      expect(offersCoachChoice({ ...CHOICE, [missing]: "" })).toBe(false);
    }
    expect(offersCoachChoice({ ...CHOICE, ELEVENLABS_VOICE_ID_MALE: "../x" })).toBe(false);
    expect(offersCoachChoice({ ...CHOICE, NODE_ENV: "production" })).toBe(false);
  });

  it("works with HeyGen and Google, but not with HeyGen's single test avatar", () => {
    const heygen = { ...HEYGEN, LIVEAVATAR_AVATAR_ID_FEMALE: AVATAR_ID, LIVEAVATAR_AVATAR_ID_MALE: HEYGEN_SANDBOX_AVATAR, GOOGLE_TTS_VOICE_FEMALE: "en-GB-Neural2-A", GOOGLE_TTS_VOICE_MALE: "en-GB-Neural2-B" };
    expect(coachConfig("male", heygen)).toMatchObject({ avatarId: HEYGEN_SANDBOX_AVATAR, speech: { voice: "en-GB-Neural2-B" } });
    expect(offersCoachChoice({ ...heygen, LIVEAVATAR_SANDBOX: "true" })).toBe(false);
  });

  it("matches the face and voice to the coach, and otherwise uses the shared settings", () => {
    expect(coachConfig("female", CHOICE)).toMatchObject({ faceId: "face-f", speech: { voice: "voicef" } });
    expect(coachConfig("male", CHOICE)).toMatchObject({ faceId: "face-m", speech: { voice: "voicem" } });
    expect(coachConfig(undefined, CHOICE)).toEqual(avatarConfig(CHOICE));
    expect(coachConfig("male", ELEVENLABS)).toEqual(avatarConfig(ELEVENLABS));
  });

  it("uses the choice in the routes for coaching, never for interviews or unknown values", async () => {
    for (const [k, v] of Object.entries({ ...CHOICE, AVATAR_VOICE: "elevenlabs" })) vi.stubEnv(k, v ?? "");
    vi.stubEnv("SIMLI_FACE_ID", "face-shared");
    expect(await (await availability()).json()).toMatchObject({ coachChoice: true });
    const provider = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => Response.json({ session_token: "t" }));
    vi.stubGlobal("fetch", provider);
    await startSession(request("/api/avatar/session", { purpose: "coach", coach: "male" }));
    await startSession(request("/api/avatar/session", { purpose: "interview", coach: "male" }));
    await startSession(request("/api/avatar/session", { purpose: "coach", coach: "other" }));
    expect(provider.mock.calls.map(([, init]) => JSON.parse(String(init.body)).faceId)).toEqual(["face-m", "face-shared", "face-shared"]);
    await speak(request("/api/avatar/speech", { text: "Hi", coach: "male" }));
    expect(provider.mock.calls.at(-1)![0]).toContain("/voicem/stream");
  });
});
