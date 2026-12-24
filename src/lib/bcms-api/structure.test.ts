// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => jar }));

import { DELETE as deleteRoute, PATCH as patchRoute } from "@/app/api/bcms/departments/[id]/route";
import { POST as createRoute } from "@/app/api/bcms/departments/route";
import { loadLiveStructure } from "@/features/organisation/services/live-structure";

import { createJobRole, deleteJobRole, exportDepartments, listDepartments, provisionDraft, slugAvailable, updateJobRole } from "./index";

const CONFIG = { baseUrl: "https://api.example", sessionCookie: "bcms_session", production: true };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const asFetch = (fn: unknown) => fn as typeof fetch;
const sent = (mock: ReturnType<typeof vi.fn>) => {
  const [url, init] = mock.mock.calls[0] as [string, RequestInit];
  return { url, method: init.method, body: init.body ? JSON.parse(String(init.body)) : undefined };
};

// As GET /api/v1/org/departments answers.
const DEPARTMENT = {
  id: "c1feb6b9-9205-499a-84a3-ece78910789f",
  name: "Customer Success",
  shortName: null,
  isCore: false,
  label: "Customer Success",
  roleCount: 1,
  teamSize: 4,
  profiles: { approved: 0, pending: 0, draft: 0 },
  healthPercent: 50,
};

beforeEach(() => {
  jar.get.mockReset().mockReturnValue({ value: "tok" });
  vi.stubEnv("BCMS_API_URL", "https://api.example");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("departments", () => {
  it("lists them, and says why when BCMS refuses", async () => {
    expect(await listDepartments(CONFIG, "tok", asFetch(async () => json({ departments: [DEPARTMENT] })))).toEqual({
      ok: true,
      departments: [
        {
          id: DEPARTMENT.id,
          name: "Customer Success",
          shortName: null,
          isCore: false,
          roleCount: 1,
          teamSize: 4,
          healthPercent: 50,
          // A BCMS without sub-departments: every department is top level.
          parentId: null,
          level: 1,
          path: ["Customer Success"],
          childCount: 0,
          withSubDepartments: { departments: 1, roleCount: 1, teamSize: 4 },
        },
      ],
    });
    expect(await listDepartments(CONFIG, "tok", asFetch(async () => json({}, 403)))).toMatchObject({ ok: false, status: 403 });
    expect(await listDepartments(CONFIG, "tok", asFetch(async () => json({ nothing: true })))).toMatchObject({ ok: false, status: 502 });
  });

  it("reads where a sub-department sits", async () => {
    const networks = {
      ...DEPARTMENT,
      id: "d2",
      name: "Networks",
      parent: { id: "d1", name: "IT Infrastructure" },
      level: 3,
      path: ["Technology", "IT Infrastructure", "Networks"],
      childCount: 2,
      withSubDepartments: { departments: 3, roleCount: 5, teamSize: 12 },
    };
    const result = await listDepartments(CONFIG, "tok", asFetch(async () => json({ departments: [networks] })));
    expect(result.ok && result.departments[0]).toMatchObject({
      parentId: "d1",
      level: 3,
      path: ["Technology", "IT Infrastructure", "Networks"],
      childCount: 2,
      withSubDepartments: { departments: 3, roleCount: 5, teamSize: 12 },
    });
  });

  it("exports the CSV unchanged, byte-order mark included", async () => {
    const csv = "﻿name\nFinance\n";
    const result = await exportDepartments(CONFIG, "tok", asFetch(async () => new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8" } })));
    expect(result.ok && [...new Uint8Array(result.csv).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  const request = (method: string, body?: unknown, origin = "http://localhost") =>
    new Request("http://localhost/api/bcms/departments", { method, headers: { origin, host: "localhost" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const context = (id: string) => ({ params: Promise.resolve({ id }) });

  it("creates, edits and deletes through this app's routes", async () => {
    const upstream = vi.fn(async () => json({ department: DEPARTMENT }, 201));
    vi.stubGlobal("fetch", upstream);
    expect((await createRoute(request("POST", { name: " Customer Success ", isCore: false }))).status).toBe(201);
    expect(sent(upstream)).toEqual({ url: "https://api.example/api/v1/org/departments", method: "POST", body: { name: "Customer Success", isCore: false } });

    upstream.mockClear();
    expect((await patchRoute(request("PATCH", { shortName: null, isCore: true }), context("d1"))).status).toBe(200);
    expect(sent(upstream)).toEqual({ url: "https://api.example/api/v1/org/departments/d1", method: "PATCH", body: { shortName: null, isCore: true } });

    // A parent department moves it; null moves it to the top level.
    upstream.mockClear();
    expect((await createRoute(request("POST", { name: "Networks", parentId: DEPARTMENT.id }))).status).toBe(201);
    expect(sent(upstream).body).toEqual({ name: "Networks", parentId: DEPARTMENT.id });
    upstream.mockClear();
    expect((await patchRoute(request("PATCH", { parentId: null }), context("d1"))).status).toBe(200);
    expect(sent(upstream).body).toEqual({ parentId: null });

    upstream.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
    const gone = await deleteRoute(request("DELETE"), context("d1"));
    expect(await gone.json()).toEqual({ deleted: true });
    expect(sent(upstream)).toMatchObject({ url: "https://api.example/api/v1/org/departments/d1", method: "DELETE" });
  });

  it("refuses other sites, signed-out people and bad input without calling BCMS", async () => {
    const upstream = vi.fn();
    vi.stubGlobal("fetch", upstream);
    expect((await deleteRoute(request("DELETE", undefined, "https://evil.example"), context("d1"))).status).toBe(403);
    expect((await deleteRoute(request("DELETE"), context("../users"))).status).toBe(400);
    expect((await createRoute(request("POST", { name: "" }))).status).toBe(400);
    expect((await patchRoute(request("PATCH", { other: 1 }), context("d1"))).status).toBe(400);
    expect((await patchRoute(request("PATCH", { parentId: "../x" }), context("d1"))).status).toBe(400);
    jar.get.mockReturnValue(undefined);
    expect((await createRoute(request("POST", { name: "Finance" }))).status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("passes on BCMS's reason for refusing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: { code: "CONFLICT", message: "Department has roles" } }, 409)));
    const reply = await deleteRoute(request("DELETE"), context("d1"));
    expect(reply.status).toBe(409);
    expect((await reply.json()).error.message).toBe("Department has roles");
  });
});

describe("job roles", () => {
  it("creates, deactivates and deletes", async () => {
    const upstream = vi.fn(async () => json({ jobRole: { id: "r1", title: "Product Owner", isActive: false } }));
    const input = { title: "Product Owner", departmentId: "d1", overview: "Owns the backlog." };
    await createJobRole(CONFIG, "tok", input, asFetch(upstream));
    expect(sent(upstream)).toEqual({ url: "https://api.example/api/v1/job-roles", method: "POST", body: input });
    upstream.mockClear();
    expect(await updateJobRole(CONFIG, "tok", "r1", { isActive: false }, asFetch(upstream))).toMatchObject({ ok: true, role: { id: "r1", isActive: false } });
    expect(sent(upstream)).toEqual({ url: "https://api.example/api/v1/job-roles/r1", method: "PATCH", body: { isActive: false } });
    upstream.mockClear();
    expect(await deleteJobRole(CONFIG, "tok", "r1", asFetch(upstream))).toEqual({ ok: true });
    expect(sent(upstream).method).toBe("DELETE");
  });
});

describe("loadLiveStructure", () => {
  it("is off without live sign-in", async () => {
    vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "");
    expect(await loadLiveStructure()).toBeNull();
  });

  it("puts the active roles under their department", async () => {
    vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.includes("/org/departments")
          ? json({ departments: [DEPARTMENT] })
          : json({
              jobRoles: [
                { id: "r1", title: "Agent", departmentId: DEPARTMENT.id },
                { id: "r2", title: "Old role", departmentId: DEPARTMENT.id, isActive: false },
              ],
            }),
      ),
    );
    const result = await loadLiveStructure();
    if (!result?.ok) throw new Error("not loaded");
    expect(result.departments[0]!.roles.map((r) => r.title)).toEqual(["Agent"]);
    expect(result.roles.map((r) => [r.title, r.departmentName, r.isActive])).toEqual([
      ["Agent", "Customer Success", true],
      ["Old role", "Customer Success", false],
    ]);
  });
});

describe("new organisations", () => {
  it("checks an address and provisions a draft", async () => {
    expect(await slugAvailable(CONFIG, "tok", "acme", asFetch(async () => json({ slug: "acme", available: false })))).toEqual({ ok: true, available: false });
    const upstream = vi.fn(async () => json({ organisation: { id: "o1", name: "Globex", slug: "globex", status: "active" }, inviteUrl: "https://x.example/set" }));
    expect(await provisionDraft(CONFIG, "tok", "o1", asFetch(upstream))).toMatchObject({ ok: true, organisation: { id: "o1", name: "Globex", inviteUrl: "https://x.example/set" } });
    expect(sent(upstream)).toEqual({ url: "https://api.example/api/v1/organisations/o1/provision", method: "POST", body: undefined });
  });
});
