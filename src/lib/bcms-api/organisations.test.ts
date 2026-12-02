// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => jar }));

import { POST } from "@/app/api/bcms/organisations/route";

import { createOrganisation, type CreateOrganisationInput } from "./index";

const CONFIG = { baseUrl: "https://api.example", sessionCookie: "bcms_session", production: true };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const asFetch = (fn: unknown) => fn as typeof fetch;

// The body from the backend team's Postman example.
const ACME: CreateOrganisationInput = {
  name: "Acme Corp",
  slug: "acme",
  subscriptionTier: "STANDARD",
  features: ["ld_library", "assessments", "reports", "ai_coaching"],
  admin: { name: "Ada Admin", email: "ada@acme.com" },
};

beforeEach(() => {
  jar.get.mockReset();
  vi.stubEnv("BCMS_API_URL", "https://api.example");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /organisations to BCMS", () => {
  it("sends the body as BCMS takes it, with the token", async () => {
    const fetchImpl = vi.fn(async () => json({ organisation: { id: "org_1", name: "Acme Corp", slug: "acme", status: "active" } }, 201));
    const result = await createOrganisation(CONFIG, "tok", ACME, asFetch(fetchImpl));
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example/api/v1/organisations");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect(JSON.parse(String(init.body))).toEqual(ACME);
    expect(result).toMatchObject({
      ok: true,
      organisation: { id: "org_1", name: "Acme Corp", slug: "acme", status: "active", subscriptionTier: "STANDARD", admin: { email: "ada@acme.com" } },
    });
  });

  it("reads the reply wherever BCMS puts it, including the first admin's setup", async () => {
    const replies = [
      { organisation: { id: "o1", name: "Acme Corp" }, admin: { email: "ada@acme.com", activationCode: "ABC-123" } },
      { data: { organisation: { id: "o1", name: "Acme Corp" }, inviteUrl: "https://bcms.example/invite/x" } },
      { data: { id: "o1", name: "Acme Corp", subscriptionTier: { code: "STANDARD" } } },
      { id: "o1", name: "Acme Corp" },
    ];
    const results = await Promise.all(replies.map((reply) => createOrganisation(CONFIG, "tok", ACME, asFetch(async () => json(reply, 201)))));
    for (const result of results) expect(result).toMatchObject({ ok: true, organisation: { id: "o1", name: "Acme Corp", subscriptionTier: "STANDARD" } });
    expect(results[0]).toMatchObject({ organisation: { activationCode: "ABC-123" } });
    expect(results[1]).toMatchObject({ organisation: { inviteUrl: "https://bcms.example/invite/x" } });
  });

  it("passes on validation problems and conflicts with their fields", async () => {
    const invalid = json({ error: { code: "VALIDATION", message: "Invalid body", details: [{ path: ["admin", "email"], message: "Invalid email" }] } }, 422);
    expect(await createOrganisation(CONFIG, "tok", ACME, asFetch(async () => invalid))).toMatchObject({
      ok: false,
      status: 400,
      code: "VALIDATION",
      fields: { "admin.email": "Invalid email" },
    });
    const taken = json({ error: { code: "SLUG_TAKEN", message: "That address is taken" } }, 409);
    expect(await createOrganisation(CONFIG, "tok", ACME, asFetch(async () => taken))).toMatchObject({ ok: false, status: 409, code: "SLUG_TAKEN", message: "That address is taken" });
  });

  it("never retries, and warns that an outage may have created it anyway", async () => {
    const fetchImpl = vi.fn(async () => json({}, 503));
    const result = await createOrganisation(CONFIG, "tok", ACME, asFetch(fetchImpl));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: false, status: 502 });
    expect(result.ok ? "" : result.message).toMatch(/may not have been created/);
  });
});

describe("POST /api/bcms/organisations", () => {
  const post = (body: unknown, origin = "http://app") =>
    POST(new Request("http://app/api/bcms/organisations", { method: "POST", headers: { origin, host: "app", "content-type": "application/json" }, body: JSON.stringify(body) }));
  function backend(role: string) {
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith("/api/v1/auth/me") ? json({ user: { id: "u1", email: "p@example.com", role } }) : json({ organisation: { id: "o1", name: "Acme Corp", slug: "acme" } }, 201),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }
  const creations = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/api/v1/organisations"));

  it("creates the organisation for a Platform Super Admin", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    const fetchMock = backend("Platform Super Admin");
    const response = await post({ ...ACME, slug: " ACME ", admin: { name: "Ada Admin", email: "Ada@Acme.com" } });
    expect(response.status).toBe(201);
    expect((await response.json()).organisation).toMatchObject({ id: "o1", slug: "acme" });
    const sent = JSON.parse(String((creations(fetchMock)[0] as unknown as [string, RequestInit])[1].body));
    expect(sent).toEqual(ACME);
  });

  it("refuses other sites, other roles and people who are not signed in, without creating anything", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    let fetchMock = backend("Platform Super Admin");
    expect((await post(ACME, "https://evil.example")).status).toBe(403);
    expect(creations(fetchMock)).toHaveLength(0);

    fetchMock = backend("HR Admin");
    expect((await post(ACME)).status).toBe(403);
    expect(creations(fetchMock)).toHaveLength(0);

    jar.get.mockReturnValue(undefined);
    expect((await post(ACME)).status).toBe(401);
  });

  it("checks the body before sending it", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    const fetchMock = backend("Platform Super Admin");
    const response = await post({ ...ACME, slug: "../admin", features: [], admin: { name: "A", email: "nope" } });
    expect(response.status).toBe(400);
    const { error } = await response.json();
    expect(Object.keys(error.fields)).toEqual(expect.arrayContaining(["slug", "features", "admin.name", "admin.email"]));
    expect(creations(fetchMock)).toHaveLength(0);
  });
});
