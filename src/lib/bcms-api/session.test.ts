// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ value: undefined as string | undefined, delete: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (name === "bcms_session" && jar.value ? { value: jar.value } : undefined), delete: jar.delete }),
}));

import { GET as me } from "@/app/api/auth/me/route";
import { proxy } from "@/proxy";

import { getCurrentUser } from "./index";
import { isPublicPath, safeNextPath } from "./public-paths";

const CONFIG = { baseUrl: "https://api.example", sessionCookie: "bcms_session", production: true };

beforeEach(() => {
  jar.value = undefined;
  jar.delete.mockReset();
  vi.stubEnv("BCMS_API_URL", "https://api.example");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /auth/me", () => {
  it("sends the token and reads the person", async () => {
    const backend = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer t1");
      return Response.json({ user: { id: "u1", email: "ada@acme.example", role: "HR_ADMIN", organisation: { id: "o1", name: "Acme" } } });
    });
    expect(await getCurrentUser(CONFIG, "t1", backend as unknown as typeof fetch)).toMatchObject({ ok: true, user: { portal: "organisation_admin", organisationName: "Acme" } });
    expect(backend.mock.calls[0]![0]).toBe("https://api.example/api/v1/auth/me");
  });

  it("tells an ended session from an unavailable backend", async () => {
    const reply = (status: number) => vi.fn(async () => Response.json({}, { status })) as unknown as typeof fetch;
    expect(await getCurrentUser(CONFIG, "t", reply(401))).toEqual({ ok: false, status: 401 });
    expect(await getCurrentUser(CONFIG, "t", reply(500))).toEqual({ ok: false, status: 502 });
    expect(await getCurrentUser(CONFIG, "t", vi.fn(async () => { throw new Error("down"); }) as unknown as typeof fetch)).toEqual({ ok: false, status: 502 });
  });
});

describe("The /api/auth/me route", () => {
  it("answers 401 without a cookie and never calls the backend", async () => {
    const backend = vi.fn();
    vi.stubGlobal("fetch", backend);
    expect((await me()).status).toBe(401);
    expect(backend).not.toHaveBeenCalled();
  });

  it("returns the person, never the token", async () => {
    jar.value = "secret-token";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ data: { id: "u1", email: "ada@acme.example", role: "EMPLOYEE" } })));
    const response = await me();
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(text).not.toContain("secret-token");
    expect(JSON.parse(text).user).toMatchObject({ email: "ada@acme.example", portal: "employee" });
  });

  it("removes the cookie when the backend says the session ended, but not when it is down", async () => {
    jar.value = "old-token";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: "UNAUTHORIZED" } }, { status: 401 })));
    expect((await me()).status).toBe(401);
    expect(jar.delete).toHaveBeenCalledWith("bcms_session");
    jar.delete.mockReset();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
    expect((await me()).status).toBe(502);
    expect(jar.delete).not.toHaveBeenCalled();
  });
});

describe("Page guard", () => {
  const visit = (path: string, cookie?: string) =>
    proxy(new NextRequest(`http://app${path}`, { headers: cookie ? { cookie: `bcms_session=${cookie}` } : {} }));

  it("sends people without a session to sign in, and brings them back", () => {
    vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
    const response = visit("/talent/vacancies?tab=open");
    expect(response.status).toBe(307);
    const target = new URL(response.headers.get("location")!);
    expect(target.pathname).toBe("/login");
    expect(target.searchParams.get("next")).toBe("/talent/vacancies?tab=open");
    expect(visit("/talent", "t").headers.get("location")).toBeNull();
  });

  it("leaves sign-in screens, candidate links and mock mode alone", () => {
    vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
    for (const path of ["/login", "/activate", "/apply/abc", "/assessment/xyz", "/interview/123", "/"]) {
      expect(visit(path).headers.get("location")).toBeNull();
    }
    vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "mock");
    expect(visit("/talent").headers.get("location")).toBeNull();
  });

  it("returns only to our own pages after sign-in", () => {
    expect(safeNextPath("/talent?x=1")).toBe("/talent?x=1");
    for (const bad of ["https://evil.example", "//evil.example", "/\\evil", "/login", "", null]) expect(safeNextPath(bad)).toBeNull();
    expect(isPublicPath("/applyx")).toBe(false);
  });
});
