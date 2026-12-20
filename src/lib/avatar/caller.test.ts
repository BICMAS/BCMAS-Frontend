// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => jar }));
vi.mock("next/server", () => ({ connection: async () => {} }));

import { GET as availability, POST as startSession } from "@/app/api/avatar/session/route";
import { POST as speak } from "@/app/api/avatar/speech/route";

import { avatarCaller, forgetConfirmedSessions } from "./caller";
import { resetAllowance } from "./index";

/** Production on Vercel: live BCMS sign-in, Simli faces and ElevenLabs voices for both coaches. */
const PRODUCTION = {
  NODE_ENV: "production",
  NEXT_PUBLIC_AUTH_MODE: "live",
  BCMS_API_URL: "https://api.example",
  AVATAR_PROVIDER: "simli",
  SIMLI_API_KEY: "simli-secret",
  AVATAR_VOICE: "elevenlabs",
  ELEVENLABS_API_KEY: "voice-secret",
  ELEVENLABS_VOICE_ID_FEMALE: "voiceF",
  ELEVENLABS_VOICE_ID_MALE: "voiceM",
};
const request = (path: string, body?: unknown) =>
  new Request(`http://app${path}`, {
    method: "POST",
    headers: { origin: "http://app", host: "app", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const person = (features: string[] | null = ["ai_coaching"]) =>
  Response.json({ user: { id: "u1", email: "ada@acme.example", role: "EMPLOYEE", organisation: { id: "o1", name: "Acme", features } } });

/** BCMS answers /auth/me and /avatar/sessions; Simli and ElevenLabs answer everything else. */
function services(me: () => Response = () => person()) {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) => {
    if (url.endsWith("/api/v1/auth/me")) return me();
    if (url.endsWith("/api/v1/avatar/sessions")) return Response.json({ token: "bcms-token", provider: "simli" }, { status: 201 });
    if (url.includes("simli")) return Response.json({ session_token: "simli-token" });
    return new Response(new Uint8Array([0, 0, 1, 0]));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const calls = (fetchMock: ReturnType<typeof services>, part: string) => fetchMock.mock.calls.filter(([url]) => url.includes(part));
const interview = () => request("/api/avatar/session", { purpose: "interview", minutes: 20 });

beforeEach(() => {
  resetAllowance();
  forgetConfirmedSessions();
  for (const [k, v] of Object.entries(PRODUCTION)) vi.stubEnv(k, v);
  for (const k of ["LIVEAVATAR_API_KEY", "SIMLI_FACE_ID_FEMALE", "SIMLI_FACE_ID_MALE", "ELEVENLABS_VOICE_ID"]) vi.stubEnv(k, "");
  jar.get.mockReset().mockReturnValue({ value: "tok" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Video coaching in production", () => {
  it("is offered with both coaches, and is off without live sign-in", async () => {
    expect(await (await availability()).json()).toEqual({ available: true, provider: "simli", voice: "ElevenLabs", coachChoice: true });
    vi.stubEnv("ELEVENLABS_VOICE_ID_MALE", "");
    expect(await (await availability()).json()).toMatchObject({ coachChoice: false });
    vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "mock");
    expect(await (await availability()).json()).toMatchObject({ available: false });
  });

  it("asks BCMS for the session with the chosen coach, and never calls Simli itself", async () => {
    const fetchMock = services();
    expect(await (await startSession(request("/api/avatar/session", { purpose: "coach", coach: "female" }))).json()).toEqual({ token: "bcms-token", provider: "simli" });
    const init = calls(fetchMock, "/avatar/sessions")[0]?.[1];
    expect(init?.body).toBe('{"purpose":"coach","coach":"female"}');
    expect(calls(fetchMock, "simli.ai")).toHaveLength(0);
  });

  it("does not send a coach BCMS has no voice for", async () => {
    vi.stubEnv("ELEVENLABS_VOICE_ID_MALE", "");
    const fetchMock = services();
    await startSession(request("/api/avatar/session", { purpose: "coach", coach: "female" }));
    expect(calls(fetchMock, "/avatar/sessions")[0]![1]?.body).toBe('{"purpose":"coach"}');
  });

  it("speaks in the chosen coach's voice, for someone BCMS confirms once a minute", async () => {
    const fetchMock = services();
    expect((await speak(request("/api/avatar/speech", { text: "Hello", coach: "male" }))).status).toBe(200);
    expect((await speak(request("/api/avatar/speech", { text: "Again", coach: "male" }))).status).toBe(200);
    expect(calls(fetchMock, "/auth/me")).toHaveLength(1);
    expect(calls(fetchMock, "/auth/me")[0]![1]).toMatchObject({ headers: { authorization: "Bearer tok" } });
    expect(calls(fetchMock, "elevenlabs")[0]![0]).toContain("/voiceM/");
  });

  it("refuses someone signed out, or whose session has ended, without spending credit", async () => {
    const fetchMock = services(() => Response.json({}, { status: 401 }));
    jar.get.mockReturnValue(undefined);
    expect((await speak(request("/api/avatar/speech", { text: "Hi" }))).status).toBe(401);
    expect(await (await startSession(interview())).json()).toEqual({ error: "signed_out" });
    jar.get.mockReturnValue({ value: "old" });
    expect((await speak(request("/api/avatar/speech", { text: "Hi" }))).status).toBe(401);
    expect(fetchMock.mock.calls.every(([url]) => url.endsWith("/auth/me"))).toBe(true);
  });

  it("says BCMS is unavailable rather than letting a reply through", async () => {
    services(() => Response.json({}, { status: 500 }));
    expect((await speak(request("/api/avatar/speech", { text: "Hi" }))).status).toBe(502);
  });
});

describe("Video interviewer in production", () => {
  it("is offered only to signed-in people, so public candidate pages get none", async () => {
    const url = new Request("http://app/api/avatar/session?purpose=interview");
    expect(await (await availability(url)).json()).toMatchObject({ available: true, provider: "simli" });
    jar.get.mockReturnValue(undefined);
    expect(await (await availability(url)).json()).toMatchObject({ available: false });
  });

  it("starts here for a signed-in person, without needing AI Coaching", async () => {
    const fetchMock = services(() => person(["ld_library"]));
    expect(await (await startSession(interview())).json()).toEqual({ token: "simli-token", provider: "simli" });
    expect(calls(fetchMock, "/avatar/sessions")).toHaveLength(0);
  });
});

describe("The caller check", () => {
  it("needs AI Coaching for a coach session", async () => {
    services(() => person(["ld_library"]));
    const refused = await avatarCaller("coach");
    expect(refused.ok ? null : await refused.response.json()).toEqual({ error: "plan" });
    forgetConfirmedSessions();
    services(() => person(["AI Coaching"]));
    expect(await avatarCaller("coach")).toEqual({ ok: true, id: "live-u1" });
  });

  it("checks nothing outside production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const fetchMock = services();
    expect(await avatarCaller("speech")).toEqual({ ok: true, id: "local" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
