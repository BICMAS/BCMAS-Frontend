// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => jar }));

import { GET } from "@/app/api/bcms/tenants/[slug]/route";

import { getTenant, tenantSlug } from "./index";

const CONFIG = { baseUrl: "https://api.example", sessionCookie: "bcms_session", production: true };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  jar.get.mockReset();
  vi.stubEnv("BCMS_API_URL", "https://api.example");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Tenant addresses", () => {
  it("accepts lowercase letters, numbers and hyphens", () => {
    expect(tenantSlug(" ACME ")).toBe("acme");
    expect(tenantSlug("acme-uk-2")).toBe("acme-uk-2");
    expect(tenantSlug("-acme")).toBeNull();
    expect(tenantSlug("../admin")).toBeNull();
    expect(tenantSlug("")).toBeNull();
  });
});

describe("Looking up a tenant", () => {
  it("reads the tenant and sends the token when there is one", async () => {
    const fetchImpl = vi.fn(async () => json({ tenant: { slug: "acme", name: "Acme Corp", status: "active" } }));
    const result = await getTenant(CONFIG, "Acme", "tok", fetchImpl as unknown as typeof fetch);
    expect(result).toEqual({ ok: true, tenant: { slug: "acme", name: "Acme Corp", status: "active" } });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example/api/v1/tenants/acme");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
  });

  it("reports an unknown address, rate limits and outages", async () => {
    const notFound = vi.fn(async () => json({ error: { code: "TENANT_NOT_FOUND", message: "No organisation uses this address" } }, 404));
    expect(await getTenant(CONFIG, "nope", null, notFound as unknown as typeof fetch)).toMatchObject({ ok: false, status: 404, code: "TENANT_NOT_FOUND" });
    const limited = vi.fn(async () => json({}, 429));
    expect(await getTenant(CONFIG, "acme", null, limited as unknown as typeof fetch)).toMatchObject({ ok: false, status: 429 });
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await getTenant(CONFIG, "acme", null, down as unknown as typeof fetch)).toMatchObject({ ok: false, status: 502 });
  });

  it("never calls the backend with a bad address", async () => {
    const fetchImpl = vi.fn();
    expect(await getTenant(CONFIG, "a/b", null, fetchImpl as unknown as typeof fetch)).toMatchObject({ ok: false, status: 400 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("GET /api/bcms/tenants/[slug]", () => {
  const call = () => GET(new Request("http://app/api/bcms/tenants/acme"), { params: Promise.resolve({ slug: "acme" }) });
  const ACME = { tenant: { slug: "acme", name: "Acme Corp", status: "active" } };
  /** A backend whose /auth/me answers with `me` (a role, or an HTTP status) and whose tenant lookup finds Acme. */
  function backend(me: string | number) {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/api/v1/auth/me")) {
        return typeof me === "number" ? json({}, me) : json({ user: { id: "u1", email: "p@example.com", role: me } });
      }
      return json(ACME);
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }
  const tenantCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls.filter(([url]) => String(url).includes("/tenants/"));

  it("returns the tenant to a signed-in Platform Super Admin", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    const fetchMock = backend("Platform Super Admin");
    const response = await call();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(ACME);
    const [, init] = tenantCalls(fetchMock)[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer session-token");
  });

  it("refuses anyone without a session, without calling BCMS", async () => {
    jar.get.mockReturnValue(undefined);
    const fetchMock = backend("Platform Super Admin");
    const response = await call();
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe("SIGNED_OUT");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses an ended session", async () => {
    jar.get.mockReturnValue({ value: "old-token" });
    const fetchMock = backend(401);
    const response = await call();
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe("SESSION_ENDED");
    expect(tenantCalls(fetchMock)).toHaveLength(0);
  });

  it("refuses other roles", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    for (const role of ["HR Admin", "Line Manager", "Employee"]) {
      const fetchMock = backend(role);
      const response = await call();
      expect(response.status).toBe(403);
      expect(tenantCalls(fetchMock)).toHaveLength(0);
    }
  });

  it("reports BCMS being down while checking the session", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    backend(503);
    expect((await call()).status).toBe(502);
  });

  it("says when the app is not connected to BCMS", async () => {
    vi.stubEnv("BCMS_API_URL", "");
    const response = await call();
    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe("NOT_CONFIGURED");
  });
});
