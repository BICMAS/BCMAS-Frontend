// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => jar }));

import { POST } from "@/app/api/bcms/platform/support/sessions/route";

const ACME = "1a2b3c4d-5e6f-4a70-8b81-92a3b4c5d6e7";
const SESSION = { id: "4d5e6f70-8192-4da3-9eb4-c5d6e7f8091a", organisation: { id: ACME, name: "Acme" }, access: "read_only", state: "active" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const request = (body: unknown, origin = "http://app") =>
  new Request("http://app/api/bcms/platform/support/sessions", {
    method: "POST",
    headers: { "content-type": "application/json", origin, host: "app" },
    body: JSON.stringify(body),
  });

function bcms(role: string, answer: () => Response) {
  const fetchMock = vi.fn(async (url: string) => (url.endsWith("/api/v1/auth/me") ? json({ user: { id: "u1", email: "p@example.com", role } }) : answer()));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  jar.get.mockReset();
  jar.get.mockReturnValue({ value: "super-token" });
  vi.stubEnv("BCMS_API_URL", "https://api.example");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/bcms/platform/support/sessions", () => {
  it("starts the session and keeps BCMS's tenant token on the server", async () => {
    const fetchMock = bcms("Platform Super Admin", () => json({ session: SESSION, accessToken: "tenant-token", tokenType: "Bearer" }, 201));
    const response = await POST(request({ organisationId: ACME, reason: "Checking the release button" }));

    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body).toEqual({ session: SESSION });
    expect(JSON.stringify(body)).not.toContain("tenant-token");
    const [url, init] = fetchMock.mock.calls.find(([u]) => u.endsWith("/platform/support/sessions"))! as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example/api/v1/platform/support/sessions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer super-token");
    expect(JSON.parse(String(init.body))).toEqual({ organisationId: ACME, reason: "Checking the release button" });
  });

  it("refuses anyone but the Platform Super Admin", async () => {
    const fetchMock = bcms("HR Admin", () => json({ session: SESSION }, 201));
    const response = await POST(request({ organisationId: ACME, reason: "Checking the release button" }));
    expect(response.status).toBe(403);
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("/platform/support/sessions"))).toBe(false);
  });

  it("refuses another site and a short reason before asking BCMS", async () => {
    bcms("Platform Super Admin", () => json({ session: SESSION }, 201));
    expect((await POST(request({ organisationId: ACME, reason: "Checking it" }, "http://evil.example"))).status).toBe(403);
    const short = await POST(request({ organisationId: ACME, reason: "short" }));
    expect(short.status).toBe(400);
    expect((await short.json()).error.fields.reason).toMatch(/at least 10/);
  });

  it("passes on BCMS's refusal with its fields", async () => {
    bcms("Platform Super Admin", () =>
      json({ error: { code: "VALIDATION_ERROR", message: "Request validation failed", details: [{ location: "body", path: "minutes", message: "Too long" }] } }, 400),
    );
    const response = await POST(request({ organisationId: ACME, reason: "Checking the release button" }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { code: "VALIDATION_ERROR", message: "Request validation failed", fields: { minutes: "Too long" } } });
  });
});
