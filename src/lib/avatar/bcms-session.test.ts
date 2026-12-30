// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => jar }));
vi.mock("next/server", () => ({ connection: async () => {} }));

import { GET, POST } from "@/app/api/avatar/session/route";

import { bcmsCoachSpeech } from "./index";

const LIVE = { NODE_ENV: "development", NEXT_PUBLIC_AUTH_MODE: "live", BCMS_API_URL: "https://api.example", AVATAR_PROVIDER: "heygen", AVATAR_VOICE: "elevenlabs", ELEVENLABS_API_KEY: "voice-secret" };
const start = (body: unknown = { purpose: "coach", coach: "male" }) =>
  POST(new Request("http://app/api/avatar/session", { method: "POST", headers: { origin: "http://app", host: "app", "content-type": "application/json" }, body: JSON.stringify(body) }));

beforeEach(() => {
  for (const [k, v] of Object.entries(LIVE)) vi.stubEnv(k, v);
  for (const k of ["SIMLI_API_KEY", "LIVEAVATAR_API_KEY", "LIVEAVATAR_AVATAR_ID", "LIVEAVATAR_SANDBOX", "ELEVENLABS_VOICE_ID"]) vi.stubEnv(k, "");
  jar.get.mockReset().mockReturnValue({ value: "tok" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Video coach sessions from BCMS", () => {
  it("is used only when signed in through BCMS with HeyGen or Simli, in production too", () => {
    expect(bcmsCoachSpeech(LIVE)).toMatchObject({ provider: "elevenlabs", sampleRate: 24_000 });
    expect(bcmsCoachSpeech({ ...LIVE, NEXT_PUBLIC_AUTH_MODE: "mock" })).toBeNull();
    expect(bcmsCoachSpeech({ ...LIVE, AVATAR_PROVIDER: "simli" })).toMatchObject({ sampleRate: 16_000 });
    expect(bcmsCoachSpeech({ ...LIVE, AVATAR_PROVIDER: "other" })).toBeNull();
    expect(bcmsCoachSpeech({ ...LIVE, NODE_ENV: "production" })).toMatchObject({ provider: "elevenlabs" });
  });

  it("offers the coach without a HeyGen key here, but not the interviewer", async () => {
    expect(await (await GET()).json()).toEqual({ available: true, provider: "heygen", voice: "ElevenLabs", coachChoice: false });
    expect(await (await GET(new Request("http://app/api/avatar/session?purpose=interview"))).json()).toMatchObject({ available: false });
  });

  it("starts the session as the signed-in person", async () => {
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => Response.json({ token: "session", sessionId: "s", maxMinutes: 10, sandbox: !url && !init }, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    // BCMS's session id goes to the browser, which ends the session with it when the video stops.
    expect(await (await start()).json()).toEqual({ token: "session", provider: "heygen", sessionId: "s" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.example/api/v1/avatar/sessions");
    expect(init.headers).toMatchObject({ authorization: "Bearer tok" });
    expect(init.body).toBe('{"purpose":"coach"}');
  });

  it.each([
    [429, "AVATAR_ALLOWANCE_USED", 429, "allowance"],
    [403, "FEATURE_NOT_ENABLED", 403, "plan"],
    [503, "AVATAR_UNAVAILABLE", 502, "provider"],
    [401, "UNAUTHORIZED", 401, "signed_out"],
  ])("explains a %i %s", async (status, code, expected, error) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code, message: "" } }, { status })));
    const response = await start();
    expect([response.status, await response.json()]).toEqual([expected, { error }]);
  });

  it("does not call BCMS for someone signed out", async () => {
    jar.get.mockReturnValue(undefined);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect((await start()).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
