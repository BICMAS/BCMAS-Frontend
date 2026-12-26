// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => jar }));

import { GET as listRoute, POST as createRoute } from "@/app/api/bcms/access-roles/route";
import { overviewDataFrom } from "@/features/organisation/services/live-overview";

import { createAccessRole, getOrgOverview, listAccessRoles, listPermissions } from "./index";

const CONFIG = { baseUrl: "https://api.example", sessionCookie: "bcms_session", production: true };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const asFetch = (fn: unknown) => fn as typeof fetch;

// GET /api/v1/org/overview in the CMS backend.
const OVERVIEW = {
  generatedAt: "2026-12-09T10:00:00.000Z",
  totals: { departments: 2, roles: 9, approvedProfiles: 5, awaitingApproval: 3, draftProfiles: 1, workforce: 2450 },
  profileDistribution: [
    { departmentId: "d1", name: "Information Technology", label: "IT", approved: 4, pending: 1, draft: 0, total: 5 },
    { departmentId: "d2", name: "Finance", label: "Finance", approved: 1, pending: 2, draft: 1, total: 4 },
  ],
  structureHealth: { approvedProfilesPercent: 55, employeeRoleMappingPercent: 92, mappedEmployees: 2254 },
};

// The example from the request: POST /api/v1/roles.
const HR_MANAGER = { name: "HR Manager", description: "Manages people and structure", permissions: ["users.view", "structure.view", "structure.manage"] };

beforeEach(() => {
  jar.get.mockReset();
  vi.stubEnv("BCMS_API_URL", "https://api.example");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /org/overview", () => {
  it("reads the totals, the distribution and the structure health, with the session's token", async () => {
    const fetchImpl = vi.fn(async () => json(OVERVIEW));
    const result = await getOrgOverview(CONFIG, "tok", asFetch(fetchImpl));
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example/api/v1/org/overview");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect(result).toMatchObject({ ok: true, overview: { totals: OVERVIEW.totals, structureHealth: OVERVIEW.structureHealth } });
    if (!result.ok) return;

    const page = overviewDataFrom(result.overview, "Reflex Ltd.");
    expect(page.organisationName).toBe("Reflex Ltd.");
    expect(page.metrics.map((m) => [m.id, m.value])).toEqual([
      ["departments", "2"],
      ["roles", "9"],
      ["approved", "5"],
      ["pending", "3"],
      ["employees", "2,450"],
    ]);
    expect(page.distribution).toEqual([
      { department: "Information Technology", shortLabel: "IT", approved: 4, pending: 1, draft: 0, dominant: "approved", heightPercent: 100 },
      { department: "Finance", shortLabel: "Finance", approved: 1, pending: 2, draft: 1, dominant: "pending", heightPercent: 80 },
    ]);
    expect(page.structureHealth.map((h) => h.percent)).toEqual([55, 92]);
    // No industry or country set yet.
    expect([page.industry, page.country]).toEqual(["", ""]);
  });

  it("shows the industry and country the organisation admin set", async () => {
    const withOrganisation = { ...OVERVIEW, organisation: { name: "Reflex Ltd.", industry: "Manufacturing", country: "NG", countryName: "Nigeria" } };
    const result = await getOrgOverview(CONFIG, "tok", asFetch(async () => json(withOrganisation)));
    if (!result.ok) throw new Error("expected the overview");
    const page = overviewDataFrom(result.overview, "Reflex Ltd.");
    expect([page.industry, page.country]).toEqual(["Manufacturing", "Nigeria"]);
  });

  it("says why when BCMS refuses or cannot answer", async () => {
    expect(await getOrgOverview(CONFIG, "tok", asFetch(async () => json({ error: { message: "Missing permission" } }, 403)))).toMatchObject({ ok: false, status: 403 });
    expect(await getOrgOverview(CONFIG, "tok", asFetch(async () => json({}, 401)))).toMatchObject({ ok: false, status: 401 });
    expect(await getOrgOverview(CONFIG, "tok", asFetch(async () => json({ nothing: true })))).toMatchObject({ ok: false, status: 502 });
    expect(await getOrgOverview(CONFIG, "tok", asFetch(async () => Promise.reject(new Error("down"))))).toMatchObject({ ok: false, status: 502 });
  });
});

describe("Access roles (/roles)", () => {
  it("creates a role with POST /roles and exactly the body given", async () => {
    const fetchImpl = vi.fn(async () => json({ role: { id: "r1", ...HR_MANAGER, isSystem: false, userCount: 0 } }, 201));
    const result = await createAccessRole(CONFIG, "tok", HR_MANAGER, asFetch(fetchImpl));
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example/api/v1/roles");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual(HR_MANAGER);
    expect(result).toEqual({ ok: true, role: { id: "r1", ...HR_MANAGER, isSystem: false, userCount: 0 } });
  });

  it("passes on a taken name, a permission the caller lacks, and field problems", async () => {
    const taken = await createAccessRole(
      CONFIG,
      "tok",
      HR_MANAGER,
      asFetch(async () => json({ error: { code: "CONFLICT", message: 'A role named "HR Manager" already exists in this organisation' } }, 409)),
    );
    expect(taken).toMatchObject({ ok: false, status: 409, message: 'A role named "HR Manager" already exists in this organisation' });
    const above = await createAccessRole(
      CONFIG,
      "tok",
      HR_MANAGER,
      asFetch(async () => json({ error: { code: "FORBIDDEN", message: "You cannot grant permissions that you do not have yourself" } }, 403)),
    );
    expect(above).toMatchObject({ ok: false, status: 403, message: "You cannot grant permissions that you do not have yourself" });
    const bad = await createAccessRole(
      CONFIG,
      "tok",
      { ...HR_MANAGER, permissions: ["nope.nope"] },
      asFetch(async () => json({ error: { code: "BAD_REQUEST", message: "Validation failed", details: [{ location: "body", path: "permissions.0", message: "Permission must be one of: users.view" }] } }, 400)),
    );
    expect(bad).toMatchObject({ ok: false, status: 400, fields: { "permissions.0": "Permission must be one of: users.view" } });
  });

  it("lists the roles and the permissions for the form", async () => {
    const roles = await listAccessRoles(
      CONFIG,
      "tok",
      asFetch(async () =>
        json({
          roles: [
            { id: "a", name: "Organisation Admin", description: null, permissions: ["users.view", "roles.manage"], isSystem: true, userCount: 1 },
            { id: "b", name: "HR Manager", description: "Manages people", permissions: ["users.view"], isSystem: false, userCount: 0 },
          ],
        }),
      ),
    );
    expect(roles).toMatchObject({ ok: true, roles: [{ name: "Organisation Admin", isSystem: true }, { name: "HR Manager", isSystem: false }] });
    const fetchImpl = vi.fn(async () => json({ permissions: [{ key: "users.view", description: "See the people" }, { nokey: true }] }));
    expect(await listPermissions(CONFIG, "tok", asFetch(fetchImpl))).toEqual({ ok: true, permissions: [{ key: "users.view", description: "See the people" }] });
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe("https://api.example/api/v1/roles/permissions");
  });
});

describe("/api/bcms/access-roles", () => {
  const post = (body: unknown, origin = "https://app.example") =>
    createRoute(
      new Request("https://app.example/api/bcms/access-roles", {
        method: "POST",
        headers: { origin, host: "app.example", "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );

  it("forwards a valid role to BCMS with the session's token", async () => {
    jar.get.mockReturnValue({ value: "tok" });
    const fetchMock = vi.fn(async () => json({ role: { id: "r1", ...HR_MANAGER } }, 201));
    vi.stubGlobal("fetch", fetchMock);
    const response = await post({ ...HR_MANAGER, permissions: [...HR_MANAGER.permissions, "users.view"] });
    expect(response.status).toBe(201);
    expect((await response.json()).role.name).toBe("HR Manager");
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual(HR_MANAGER);
  });

  it("refuses other sites, signed-out people and bad bodies before calling BCMS", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    jar.get.mockReturnValue({ value: "tok" });
    expect((await post(HR_MANAGER, "https://evil.example")).status).toBe(403);
    const bad = await post({ name: "", permissions: ["users.view"] });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.fields.name).toBe("Name is required");
    expect((await post({ ...HR_MANAGER, isSystem: true })).status).toBe(400);
    jar.get.mockReturnValue(undefined);
    expect((await post(HR_MANAGER)).status).toBe(401);
    expect((await listRoute()).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
