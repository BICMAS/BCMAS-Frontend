// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => jar }));

import { GET } from "@/app/api/bcms/organisations/subscription-tiers/route";

import { getSubscriptionTiers, subscriptionTierFrom } from "./index";

const CONFIG = { baseUrl: "https://api.example", sessionCookie: "bcms_session", production: true };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const asFetch = (fn: unknown) => fn as typeof fetch;

beforeEach(() => {
  jar.get.mockReset();
  vi.stubEnv("BCMS_API_URL", "https://api.example");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Reading a tier", () => {
  it("takes the usual field names", () => {
    expect(
      subscriptionTierFrom({
        id: "t1",
        name: "Enterprise",
        code: "ENT",
        description: "Everything",
        priceMonthly: 1200,
        currency: "USD",
        billingCycle: "month",
        maxUsers: "5000",
        features: ["AI Coaching", { name: "Reports" }],
      }),
    ).toEqual({
      id: "t1",
      name: "Enterprise",
      code: "ENT",
      description: "Everything",
      price: "1200 USD",
      billingPeriod: "month",
      maxUsers: 5000,
      features: ["AI Coaching", "Reports"],
    });
  });

  it("copes with sparse tiers, plain names and feature flags", () => {
    expect(subscriptionTierFrom("Starter")).toMatchObject({ id: "Starter", name: "Starter", features: [] });
    expect(subscriptionTierFrom({ label: "Pilot", key: "pilot", entitlements: { aiCoaching: true, reports: false } })).toMatchObject({
      id: "pilot",
      name: "Pilot",
      features: ["aiCoaching"],
      price: null,
      maxUsers: null,
    });
    expect(subscriptionTierFrom({ id: "x" })).toBeNull();
  });

  it("always has the code BCMS validates against, never the display name", () => {
    expect(subscriptionTierFrom({ value: "PILOT_TRIAL", label: "Pilot / Trial" })?.code).toBe("PILOT_TRIAL");
    expect(subscriptionTierFrom({ id: "ENTERPRISE_PLUS", name: "Enterprise Plus" })?.code).toBe("ENTERPRISE_PLUS");
    expect(subscriptionTierFrom({ id: "8f1c2d9e-uuid", name: "Pilot / Trial" })?.code).toBe("PILOT_TRIAL");
    expect(subscriptionTierFrom({ name: "Enterprise Plus" })?.code).toBe("ENTERPRISE_PLUS");
    expect(subscriptionTierFrom("Standard")?.code).toBe("STANDARD");
  });
});

describe("GET /organisations/subscription-tiers from BCMS", () => {
  it("sends the token and reads the list wherever BCMS puts it", async () => {
    for (const body of [[{ name: "A" }], { tiers: [{ name: "A" }] }, { data: [{ name: "A" }] }, { data: { tiers: [{ name: "A" }] } }]) {
      const fetchImpl = vi.fn(async () => json(body));
      const result = await getSubscriptionTiers(CONFIG, "tok", asFetch(fetchImpl));
      expect(result).toMatchObject({ ok: true, tiers: [{ name: "A" }] });
      const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe("https://api.example/api/v1/organisations/subscription-tiers");
      expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    }
  });

  it("drops tiers without a name", async () => {
    const result = await getSubscriptionTiers(CONFIG, "tok", asFetch(async () => json({ tiers: [{ name: "A" }, { id: "nameless" }] })));
    expect(result).toMatchObject({ ok: true, tiers: [{ name: "A" }] });
  });

  it("reports ended sessions, refusals, rate limits, outages and odd replies", async () => {
    const statusOf = async (fetchImpl: unknown) => {
      const result = await getSubscriptionTiers(CONFIG, "tok", asFetch(fetchImpl));
      return result.ok ? 200 : result.status;
    };
    expect(await statusOf(async () => json({}, 401))).toBe(401);
    expect(await statusOf(async () => json({}, 403))).toBe(403);
    expect(await statusOf(async () => json({}, 429))).toBe(429);
    expect(await statusOf(async () => json({}, 500))).toBe(502);
    expect(await statusOf(async () => json({ message: "ok" }))).toBe(502);
    expect(
      await statusOf(async () => {
        throw new TypeError("fetch failed");
      }),
    ).toBe(502);
  });
});

describe("GET /api/bcms/organisations/subscription-tiers", () => {
  function backend(role: string) {
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith("/api/v1/auth/me")
        ? json({ user: { id: "u1", email: "p@example.com", role } })
        : json({ tiers: [{ id: "t1", name: "Enterprise" }] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("returns the tiers to a signed-in Platform Super Admin", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    backend("Platform Super Admin");
    const response = await GET();
    expect(response.status).toBe(200);
    expect((await response.json()).tiers).toMatchObject([{ id: "t1", name: "Enterprise" }]);
  });

  it("refuses other roles and people who are not signed in", async () => {
    jar.get.mockReturnValue({ value: "session-token" });
    const fetchMock = backend("HR Admin");
    expect((await GET()).status).toBe(403);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("subscription-tiers"))).toBe(false);
    jar.get.mockReturnValue(undefined);
    expect((await GET()).status).toBe(401);
  });
});
