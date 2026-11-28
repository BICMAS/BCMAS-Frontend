// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ set: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => jar }));

import { POST as setPasswordRoute } from "@/app/api/auth/set-password/route";

import { setPassword } from "./index";

const CONFIG = { baseUrl: "https://api.example", sessionCookie: "bcms_session", production: true };
const request = (body: unknown, origin = "http://app") =>
  new Request("http://app/api/auth/set-password", {
    method: "POST",
    headers: { origin, host: "app", "content-type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  jar.set.mockReset();
  vi.stubEnv("BCMS_API_URL", "https://api.example");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Set password", () => {
  it("sends the token and password only", async () => {
    const backend = vi.fn(async () => Response.json({ message: "Password set" }));
    expect(await setPassword(CONFIG, { token: "invite-token", password: "Strong-Password-1!", ip: "203.0.113.9" }, backend as unknown as typeof fetch)).toEqual({ ok: true, session: null });
    const [url, init] = backend.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example/api/v1/auth/set-password");
    expect(JSON.parse(String(init.body))).toEqual({ token: "invite-token", password: "Strong-Password-1!" });
    expect(new Headers(init.headers).get("x-forwarded-for")).toBe("203.0.113.9");
  });

  it("signs the person in when the reply carries a token and the person", async () => {
    const backend = vi.fn(async () => Response.json({ accessToken: "secret-token", user: { id: "u1", email: "ada@acme.example", role: "EMPLOYEE" } }));
    expect(await setPassword(CONFIG, { token: "t", password: "p", ip: null }, backend as unknown as typeof fetch)).toMatchObject({
      ok: true,
      session: { token: "secret-token", user: { email: "ada@acme.example" } },
    });
  });

  it("passes on an expired invitation and password rules", async () => {
    const reply = (body: unknown) => vi.fn(async () => Response.json(body, { status: 400 })) as unknown as typeof fetch;
    expect(await setPassword(CONFIG, { token: "x", password: "p", ip: null }, reply({ error: { code: "INVALID_TOKEN", message: "This link is invalid or has expired." } }))).toMatchObject({
      ok: false,
      code: "INVALID_TOKEN",
      message: "This link is invalid or has expired.",
    });
    expect(await setPassword(CONFIG, { token: "x", password: "p", ip: null }, reply({ error: { details: [{ path: "password", message: "Password must be at least 12 characters" }] } }))).toMatchObject({
      fields: { password: "Password must be at least 12 characters" },
    });
  });
});

describe("The /api/auth/set-password route", () => {
  it("keeps any token in an httpOnly cookie and never returns it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ token: "secret-token", user: { id: "u1", email: "ada@acme.example", role: "HRBP" } })));
    const response = await setPasswordRoute(request({ token: "invite", password: "Strong-Password-1!" }));
    const text = await response.text();
    expect(text).not.toContain("secret-token");
    expect(JSON.parse(text).user).toMatchObject({ portal: "hr_ld_admin" });
    expect(jar.set).toHaveBeenCalledWith("bcms_session", "secret-token", expect.objectContaining({ httpOnly: true }));
  });

  it("returns no person and sets no cookie when the backend only confirms", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "ok" })));
    const response = await setPasswordRoute(request({ token: "invite", password: "Strong-Password-1!" }));
    expect(await response.json()).toEqual({ user: null });
    expect(jar.set).not.toHaveBeenCalled();
  });

  it("refuses other sites and empty forms without calling the backend", async () => {
    const backend = vi.fn();
    vi.stubGlobal("fetch", backend);
    expect((await setPasswordRoute(request({ token: "a", password: "b" }, "http://evil"))).status).toBe(403);
    expect((await setPasswordRoute(request({ token: "", password: "" }))).status).toBe(400);
    expect(backend).not.toHaveBeenCalled();
  });
});
