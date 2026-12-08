// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => jar }));

import { GET as getOne, PATCH } from "@/app/api/bcms/organisations/[id]/route";
import { GET as list } from "@/app/api/bcms/organisations/route";

import { POST as resendRoute } from "@/app/api/bcms/organisations/[id]/admins/[userId]/resend-invite/route";

import { getOrganisation, getPlatformOverview, listOrganisations, organisationFrom, resendAdminInvite, updateOrganisation } from "./index";
import { GET as overviewRoute } from "@/app/api/bcms/platform/overview/route";

const CONFIG = { baseUrl: "https://api.example", sessionCookie: "bcms_session", production: true };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const asFetch = (fn: unknown) => fn as typeof fetch;

// The body from the backend team's Postman example.
const GLOBEX_PATCH = { subscriptionTier: "ENTERPRISE_PLUS", admin: { email: "gary@globex.com" } };
const GLOBEX = { id: "org_9", name: "Globex", slug: "globex", subscriptionTier: "STANDARD", status: "active", isActive: true, features: ["reports"], admin: { name: "Gary", email: "old@globex.com" } };

beforeEach(() => {
  jar.get.mockReset();
  vi.stubEnv("BCMS_API_URL", "https://api.example");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Reading an organisation", () => {
  it("takes the usual shapes and skips records without an id or name", () => {
    expect(organisationFrom(GLOBEX)).toEqual(GLOBEX);
    expect(organisationFrom({ _id: "o1", name: "Acme", subscriptionTier: { code: "PILOT" }, features: [{ code: "ai_coaching" }], admins: [{ email: "a@acme.com" }] })).toMatchObject({
      id: "o1",
      subscriptionTier: "PILOT",
      features: ["ai_coaching"],
      admin: { email: "a@acme.com" },
    });
    expect(organisationFrom({ name: "No id" })).toBeNull();
  });
});

describe("GET /organisations from BCMS", () => {
  it("reads the list wherever BCMS puts it and follows the cursor", async () => {
    for (const body of [[GLOBEX], { organisations: [GLOBEX] }, { data: [GLOBEX] }, { data: { items: [GLOBEX] } }]) {
      expect(await listOrganisations(CONFIG, "tok", {}, asFetch(async () => json(body)))).toMatchObject({ ok: true, organisations: [{ id: "org_9" }] });
    }
    const pages = vi.fn(async (url: string) =>
      new URL(url).searchParams.get("cursor") === "p2" ? json({ items: [{ id: "o2", name: "Two" }] }) : json({ items: [GLOBEX], nextCursor: "p2" }),
    );
    const result = await listOrganisations(CONFIG, "tok", {}, asFetch(pages));
    expect(result.ok && result.organisations.map((o) => o.id)).toEqual(["org_9", "o2"]);
    expect(pages).toHaveBeenCalledTimes(2);
  });
});

describe("PATCH /organisations/{id} to BCMS", () => {
  it("sends only the changed fields, with the token", async () => {
    const fetchImpl = vi.fn(async () => json({ organisation: { ...GLOBEX, subscriptionTier: "ENTERPRISE_PLUS", admin: { name: "Gary", email: "gary@globex.com" } } }));
    const result = await updateOrganisation(CONFIG, "tok", "org_9", GLOBEX_PATCH, asFetch(fetchImpl));
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example/api/v1/organisations/org_9");
    expect(init.method).toBe("PATCH");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect(JSON.parse(String(init.body))).toEqual(GLOBEX_PATCH);
    expect(result).toMatchObject({ ok: true, organisation: { subscriptionTier: "ENTERPRISE_PLUS", admin: { email: "gary@globex.com" } } });
  });

  it("reports a missing organisation, conflicts and outages, and never retries", async () => {
    expect(await updateOrganisation(CONFIG, "tok", "gone", GLOBEX_PATCH, asFetch(async () => json({ error: { code: "ORG_NOT_FOUND" } }, 404)))).toMatchObject({ ok: false, status: 404 });
    const taken = json({ error: { code: "EMAIL_TAKEN", message: "That email has an account", details: [{ path: "admin.email", message: "Already used" }] } }, 409);
    expect(await updateOrganisation(CONFIG, "tok", "org_9", GLOBEX_PATCH, asFetch(async () => taken))).toMatchObject({ ok: false, status: 409, fields: { "admin.email": "Already used" } });
    const down = vi.fn(async () => json({}, 503));
    expect(await updateOrganisation(CONFIG, "tok", "org_9", GLOBEX_PATCH, asFetch(down))).toMatchObject({ ok: false, status: 502 });
    expect(down).toHaveBeenCalledTimes(1);
  });
});

describe("Routes", () => {
  const patch = (id: string, body: unknown, origin = "http://app") =>
    PATCH(new Request(`http://app/api/bcms/organisations/${id}`, { method: "PATCH", headers: { origin, host: "app", "content-type": "application/json" }, body: JSON.stringify(body) }), {
      params: Promise.resolve({ id }),
    });
  function backend(role: string) {
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith("/api/v1/auth/me") ? json({ user: { id: "u1", email: "p@example.com", role } }) : url.endsWith("/api/v1/organisations") ? json({ organisations: [GLOBEX] }) : json({ organisation: GLOBEX }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }
  const patches = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter(([url]) => String(url).includes("/api/v1/organisations/"));

  it("passes the Postman body through unchanged for a Platform Super Admin", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    const fetchMock = backend("Platform Super Admin");
    const response = await patch("org_9", { subscriptionTier: "ENTERPRISE_PLUS", admin: { email: " Gary@Globex.com " } });
    expect(response.status).toBe(200);
    expect(JSON.parse(String((patches(fetchMock)[0] as unknown as [string, RequestInit])[1].body))).toEqual(GLOBEX_PATCH);
  });

  it("rejects empty, unknown or invalid changes and bad ids without calling BCMS", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    const fetchMock = backend("Platform Super Admin");
    expect((await patch("org_9", {})).status).toBe(400);
    expect((await patch("org_9", { status: "active" })).status).toBe(400);
    expect((await patch("org_9", { admin: {} })).status).toBe(400);
    expect((await patch("org_9", { admin: { email: "nope" } })).status).toBe(400);
    expect((await patch("..", GLOBEX_PATCH)).status).toBe(400);
    expect(patches(fetchMock)).toHaveLength(0);
  });

  it("refuses other sites, other roles and signed-out people", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    let fetchMock = backend("Platform Super Admin");
    expect((await patch("org_9", GLOBEX_PATCH, "https://evil.example")).status).toBe(403);
    fetchMock = backend("HR Admin");
    expect((await patch("org_9", GLOBEX_PATCH)).status).toBe(403);
    expect((await list(new Request("http://app/api/bcms/organisations"))).status).toBe(403);
    expect(patches(fetchMock)).toHaveLength(0);
    jar.get.mockReturnValue(undefined);
    expect((await patch("org_9", GLOBEX_PATCH)).status).toBe(401);
  });

  it("lists organisations for a Platform Super Admin", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    backend("Platform Super Admin");
    const response = await list(new Request("http://app/api/bcms/organisations"));
    expect(response.status).toBe(200);
    expect((await response.json()).organisations).toMatchObject([{ id: "org_9", name: "Globex" }]);
  });
});

describe("Drafts and single organisations", () => {
  it("asks BCMS for drafts with ?status=draft", async () => {
    const fetchImpl = vi.fn(async () => json({ organisations: [{ id: "d1", slug: "globex", status: "draft" }] }));
    const result = await listOrganisations(CONFIG, "tok", { status: "draft" }, asFetch(fetchImpl));
    expect(new URL((fetchImpl.mock.calls[0] as unknown as [string])[0]).searchParams.get("status")).toBe("draft");
    // A draft with only a slug so far is still listed, under its slug.
    expect(result).toMatchObject({ ok: true, organisations: [{ id: "d1", name: "globex", status: "draft" }] });
  });

  it("reads one organisation from GET /organisations/{id}", async () => {
    const fetchImpl = vi.fn(async () => json({ data: GLOBEX }));
    expect(await getOrganisation(CONFIG, "tok", "org_9", asFetch(fetchImpl))).toEqual({ ok: true, organisation: GLOBEX });
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe("https://api.example/api/v1/organisations/org_9");
    expect(await getOrganisation(CONFIG, "tok", "gone", asFetch(async () => json({}, 404)))).toMatchObject({ ok: false, status: 404 });
  });

  function backend(role = "Platform Super Admin") {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) =>
      url.endsWith("/api/v1/auth/me") ? json({ user: { id: "u1", email: "p@example.com", role } }) : url.includes("/organisations/") ? json({ organisation: GLOBEX }) : json({ organisations: [] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("passes ?status=draft through the list route and refuses odd statuses", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    const fetchMock = backend();
    expect((await list(new Request("http://app/api/bcms/organisations?status=draft"))).status).toBe(200);
    const sent = fetchMock.mock.calls.map(([url]) => String(url)).find((url) => url.includes("/api/v1/organisations"))!;
    expect(new URL(sent).searchParams.get("status")).toBe("draft");
    expect((await list(new Request("http://app/api/bcms/organisations?status=DROP%20TABLE"))).status).toBe(400);
  });

  it("serves one organisation to a Platform Super Admin only", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    backend();
    const ok = await getOne(new Request("http://app/api/bcms/organisations/org_9"), { params: Promise.resolve({ id: "org_9" }) });
    expect(ok.status).toBe(200);
    expect((await ok.json()).organisation).toMatchObject({ id: "org_9" });
    expect((await getOne(new Request("http://app/x"), { params: Promise.resolve({ id: "../x" }) })).status).toBe(400);
    backend("Employee");
    expect((await getOne(new Request("http://app/x"), { params: Promise.resolve({ id: "org_9" }) })).status).toBe(403);
  });

  it("lets a draft's slug be changed with PATCH", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    const fetchMock = backend();
    const response = await PATCH(
      new Request("http://app/api/bcms/organisations/d1", { method: "PATCH", headers: { origin: "http://app", host: "app" }, body: JSON.stringify({ slug: "Globex-UK" }) }),
      { params: Promise.resolve({ id: "d1" }) },
    );
    expect(response.status).toBe(200);
    const sent = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH")!;
    expect(JSON.parse(String(sent[1]!.body))).toEqual({ slug: "globex-uk" });
  });
});

describe("Suspending, reactivating and searching", () => {
  it("reads isActive as the status when BCMS gives no status", () => {
    expect(organisationFrom({ id: "o1", name: "Acme", isActive: false })).toMatchObject({ isActive: false, status: "suspended" });
    expect(organisationFrom({ id: "o1", name: "Acme", isActive: true, status: "active" })).toMatchObject({ isActive: true, status: "active" });
  });

  it("sends {isActive:false} and {isActive:true} exactly", async () => {
    for (const isActive of [false, true]) {
      const fetchImpl = vi.fn(async () => json({ organisation: { ...GLOBEX, isActive } }));
      const result = await updateOrganisation(CONFIG, "tok", "org_9", { isActive }, asFetch(fetchImpl));
      expect(JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ isActive });
      expect(result).toMatchObject({ ok: true, organisation: { isActive } });
    }
  });

  it("lets the PATCH route through a boolean isActive only", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) =>
      url.endsWith("/api/v1/auth/me") ? json({ user: { id: "u1", email: "p@example.com", role: "Platform Super Admin" } }) : json({ organisation: GLOBEX }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const send = (body: unknown) =>
      PATCH(new Request("http://app/api/bcms/organisations/org_9", { method: "PATCH", headers: { origin: "http://app", host: "app" }, body: JSON.stringify(body) }), {
        params: Promise.resolve({ id: "org_9" }),
      });
    expect((await send({ isActive: false })).status).toBe(200);
    expect((await send({ isActive: "no" })).status).toBe(400);
    const patches = fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH");
    expect(patches).toHaveLength(1);
    expect(JSON.parse(String(patches[0]![1]!.body))).toEqual({ isActive: false });
  });

  it("passes ?search= to BCMS, trimmed", async () => {
    const fetchImpl = vi.fn(async () => json({ organisations: [GLOBEX] }));
    await listOrganisations(CONFIG, "tok", { search: "glob" }, asFetch(fetchImpl));
    expect(new URL((fetchImpl.mock.calls[0] as unknown as [string])[0]).searchParams.get("search")).toBe("glob");

    jar.get.mockReturnValue({ value: "session-token" });
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(async (url) =>
      url.endsWith("/api/v1/auth/me") ? json({ user: { id: "u1", email: "p@example.com", role: "Platform Super Admin" } }) : json({ organisations: [] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await list(new Request("http://app/api/bcms/organisations?search=%20Acme%20Corp%20"));
    const sent = fetchMock.mock.calls.map(([url]) => url).find((url) => url.includes("/api/v1/organisations"))!;
    expect(new URL(sent).searchParams.get("search")).toBe("Acme Corp");
  });
});

describe("Platform overview", () => {
  const OVERVIEW = {
    data: {
      totals: { organisations: 12, activeOrganisations: 10, suspendedOrganisations: 1, users: { total: 840, active: 790 } },
      monthly: [
        { month: "2026-08", organisations: 8, users: 600 },
        { month: "2026-09", organisations: 12, users: 840 },
      ],
      topOrganisations: [{ id: "o1", name: "Acme", subscriptionTier: { code: "STANDARD" }, userCount: 320, isActive: true }],
    },
  };

  it("asks for months and limit, and reads stats, the monthly trend and the organisations", async () => {
    const fetchImpl = vi.fn(async () => json(OVERVIEW));
    const result = await getPlatformOverview(CONFIG, "tok", { months: 5, limit: 5 }, asFetch(fetchImpl));
    const url = new URL((fetchImpl.mock.calls[0] as unknown as [string])[0]);
    expect(url.pathname).toBe("/api/v1/platform/overview");
    expect(url.search).toBe("?months=5&limit=5");
    expect(result.ok && result.overview).toEqual({
      stats: [
        { key: "organisations", label: "Organisations", value: 12 },
        { key: "activeOrganisations", label: "Active organisations", value: 10 },
        { key: "suspendedOrganisations", label: "Suspended organisations", value: 1 },
        { key: "users.total", label: "Users: total", value: 840 },
        { key: "users.active", label: "Users: active", value: 790 },
      ],
      trend: [
        { label: "2026-08", values: { organisations: 8, users: 600 } },
        { label: "2026-09", values: { organisations: 12, users: 840 } },
      ],
      organisations: [{ id: "o1", name: "Acme", subscriptionTier: "STANDARD", status: "active", users: 320 }],
    });
  });

  it("serves it to a Platform Super Admin with months=5&limit=5 by default, and checks the bounds", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(async (url) =>
      url.endsWith("/api/v1/auth/me") ? json({ user: { id: "u1", email: "p@example.com", role: "Platform Super Admin" } }) : json(OVERVIEW),
    );
    vi.stubGlobal("fetch", fetchMock);
    const ok = await overviewRoute(new Request("http://app/api/bcms/platform/overview"));
    expect(ok.status).toBe(200);
    expect((await ok.json()).overview.stats).toHaveLength(5);
    expect(new URL(fetchMock.mock.calls.map(([u]) => u).find((u) => u.includes("/platform/overview"))!).search).toBe("?months=5&limit=5");
    expect((await overviewRoute(new Request("http://app/api/bcms/platform/overview?months=99"))).status).toBe(400);
    expect((await overviewRoute(new Request("http://app/api/bcms/platform/overview?limit=abc"))).status).toBe(400);
  });
});

describe("An organisation's admins", () => {
  it("reads BCMS's admins list and the admin typed into a draft", () => {
    const org = organisationFrom({
      id: "o1",
      name: "Reflex Ltd.",
      admins: [{ id: "u1", firstName: "James", lastName: "Reflex", email: "james@reflexlimited.com", status: "invited" }, { email: "no-id@x.com" }],
    });
    expect(org?.admins).toEqual([{ id: "u1", name: "James Reflex", email: "james@reflexlimited.com", status: "invited" }]);
    expect(org?.admin).toEqual({ name: "James Reflex", email: "james@reflexlimited.com" });
    expect(organisationFrom({ id: "d1", name: "Globex Ltd", status: "draft", draftAdmin: { name: "Gary", email: "gary@globex.com" } })?.admin).toEqual({
      name: "Gary",
      email: "gary@globex.com",
    });
  });
});

describe("POST /organisations/{id}/admins/{userId}/resend-invite", () => {
  it("returns whether BCMS emailed the new link, and the link itself", async () => {
    const fetchImpl = vi.fn(async () => json({ inviteSent: false, inviteUrl: "https://app.example/set-password?token=abc" }));
    const result = await resendAdminInvite(CONFIG, "tok", "o1", "u1", asFetch(fetchImpl));
    expect(result).toEqual({ ok: true, inviteSent: false, inviteUrl: "https://app.example/set-password?token=abc" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example/api/v1/organisations/o1/admins/u1/resend-invite");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
  });

  it("never passes on a link that is not http(s), and reports an admin who already signed in", async () => {
    expect(await resendAdminInvite(CONFIG, "tok", "o1", "u1", asFetch(async () => json({ inviteSent: true, inviteUrl: "javascript:alert(1)" })))).toEqual({
      ok: true,
      inviteSent: true,
      inviteUrl: null,
    });
    const taken = await resendAdminInvite(
      CONFIG,
      "tok",
      "o1",
      "u1",
      asFetch(async () => json({ error: { code: "ALREADY_ACTIVATED", message: "This admin has already set their password" } }, 409)),
    );
    expect(taken).toMatchObject({ ok: false, status: 409, code: "ALREADY_ACTIVATED", message: "This admin has already set their password" });
  });

  it("points the link at this app, whatever APP_URL BCMS has", async () => {
    jar.get.mockReturnValue({ value: "tok" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/auth/me")
          ? json({ user: { id: "sa", email: "sa@x.com", isSuperAdmin: true } })
          : json({ inviteSent: true, inviteUrl: "http://localhost:3000/set-password?token=J3k%2Bhj" }),
      ),
    );
    const request = new Request("https://bcmas-frontend.vercel.app/api/bcms/organisations/o1/admins/u1/resend-invite", {
      method: "POST",
      headers: { origin: "https://bcmas-frontend.vercel.app", host: "bcmas-frontend.vercel.app" },
    });
    const response = await resendRoute(request, { params: Promise.resolve({ id: "o1", userId: "u1" }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ inviteSent: true, inviteUrl: "https://bcmas-frontend.vercel.app/set-password?token=J3k%2Bhj" });
  });

  it("is refused from another site and for anyone but the Platform Super Admin", async () => {
    const params = { params: Promise.resolve({ id: "o1", userId: "u1" }) };
    const crossSite = new Request("https://app.example/api/bcms/organisations/o1/admins/u1/resend-invite", {
      method: "POST",
      headers: { origin: "https://evil.example", host: "app.example" },
    });
    expect((await resendRoute(crossSite, params)).status).toBe(403);
    jar.get.mockReturnValue(undefined);
    const sameSite = new Request("https://app.example/api/bcms/organisations/o1/admins/u1/resend-invite", {
      method: "POST",
      headers: { origin: "https://app.example", host: "app.example" },
    });
    expect((await resendRoute(sameSite, params)).status).toBe(401);
  });
});
