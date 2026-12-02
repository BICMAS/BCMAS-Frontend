// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => jar }));

import { POST } from "@/app/api/bcms/organisations/drafts/route";

import { createOrganisationDraft } from "./index";

const CONFIG = { baseUrl: "https://api.example", sessionCookie: "bcms_session", production: true };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const asFetch = (fn: unknown) => fn as typeof fetch;

// The body from the backend team's Postman example.
const GLOBEX_DRAFT = { name: "Globex Ltd", slug: "globex", subscriptionTier: "PILOT_TRIAL", admin: { name: "Gary Globex" } };

beforeEach(() => {
  jar.get.mockReset();
  vi.stubEnv("BCMS_API_URL", "https://api.example");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /organisations/drafts to BCMS", () => {
  it("sends the draft as given, with the token", async () => {
    const fetchImpl = vi.fn(async () => json({ draft: { id: "draft_1", name: "Globex Ltd", slug: "globex", status: "draft" } }, 201));
    const result = await createOrganisationDraft(CONFIG, "tok", GLOBEX_DRAFT, asFetch(fetchImpl));
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example/api/v1/organisations/drafts");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect(JSON.parse(String(init.body))).toEqual(GLOBEX_DRAFT);
    expect(result).toEqual({ ok: true, draft: { id: "draft_1", name: "Globex Ltd", slug: "globex", status: "draft" } });
  });

  it("reads the draft wherever BCMS puts it, and copes with a reply that has none", async () => {
    for (const reply of [{ organisation: { id: "d1" } }, { data: { id: "d1", status: "draft" } }, { id: "d1" }]) {
      expect(await createOrganisationDraft(CONFIG, "tok", GLOBEX_DRAFT, asFetch(async () => json(reply, 201)))).toMatchObject({ ok: true, draft: { id: "d1", name: "Globex Ltd" } });
    }
    expect(await createOrganisationDraft(CONFIG, "tok", GLOBEX_DRAFT, asFetch(async () => new Response(null, { status: 204 })))).toMatchObject({
      ok: true,
      draft: { id: null, name: "Globex Ltd", slug: "globex" },
    });
  });

  it("passes on conflicts and never retries an outage", async () => {
    const taken = json({ error: { code: "SLUG_TAKEN", message: "That address is taken", details: [{ path: "slug", message: "Already in use" }] } }, 409);
    expect(await createOrganisationDraft(CONFIG, "tok", GLOBEX_DRAFT, asFetch(async () => taken))).toMatchObject({ ok: false, status: 409, fields: { slug: "Already in use" } });
    const down = vi.fn(async () => json({}, 503));
    expect(await createOrganisationDraft(CONFIG, "tok", GLOBEX_DRAFT, asFetch(down))).toMatchObject({ ok: false, status: 502 });
    expect(down).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/bcms/organisations/drafts", () => {
  const post = (body: unknown, origin = "http://app") =>
    POST(new Request("http://app/api/bcms/organisations/drafts", { method: "POST", headers: { origin, host: "app", "content-type": "application/json" }, body: JSON.stringify(body) }));
  function backend(role: string) {
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith("/api/v1/auth/me") ? json({ user: { id: "u1", email: "p@example.com", role } }) : json({ draft: { id: "draft_1", name: "Globex Ltd" } }, 201),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }
  const drafts = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/organisations/drafts"));

  it("saves the Postman body unchanged for a Platform Super Admin", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    const fetchMock = backend("Platform Super Admin");
    const response = await post(GLOBEX_DRAFT);
    expect(response.status).toBe(201);
    expect((await response.json()).draft).toMatchObject({ id: "draft_1" });
    expect(JSON.parse(String((drafts(fetchMock)[0] as unknown as [string, RequestInit])[1].body))).toEqual(GLOBEX_DRAFT);
  });

  it("needs a name or slug, checks what is given, and refuses unknown fields", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    const fetchMock = backend("Platform Super Admin");
    const empty = await post({ subscriptionTier: "PILOT_TRIAL" });
    expect(empty.status).toBe(400);
    expect((await empty.json()).error.message).toBe("Enter at least the name or the URL slug.");
    expect((await post({ name: "Globex", slug: "Not A Slug!" })).status).toBe(400);
    expect((await post({ name: "Globex", admin: { email: "nope" } })).status).toBe(400);
    expect((await post({ name: "Globex", status: "active" })).status).toBe(400);
    expect(drafts(fetchMock)).toHaveLength(0);
  });

  it("refuses other sites, other roles and signed-out people", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    let fetchMock = backend("Platform Super Admin");
    expect((await post(GLOBEX_DRAFT, "https://evil.example")).status).toBe(403);
    fetchMock = backend("Line Manager");
    expect((await post(GLOBEX_DRAFT)).status).toBe(403);
    expect(drafts(fetchMock)).toHaveLength(0);
    jar.get.mockReturnValue(undefined);
    expect((await post(GLOBEX_DRAFT)).status).toBe(401);
  });
});
