// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => jar }));

import { GET } from "@/app/api/bcms/roles/[id]/route";
import { loadLiveRole, roleRecordFrom } from "@/features/roles/services/live-role";

import { getRole, roleFrom } from "./index";

const CONFIG = { baseUrl: "https://api.example", sessionCookie: "bcms_session", production: true };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const asFetch = (fn: unknown) => fn as typeof fetch;

// The proposed BE-024 RoleDTO, with the BE-023 profile requirements.
const ROLE = {
  id: "role_42",
  title: "Senior Data Engineer",
  department: { id: "dept_1", name: "Data Platform" },
  status: "published",
  current_profile_version: "v3",
  overview: "Builds and runs the data platform.",
  job_description: "Owns pipelines end to end.",
  employee_count: 7,
  updated_at: "2026-11-30T10:00:00Z",
  requirements: [
    { skill_id: "sk_sql", name: "SQL", required_level: 4, category: "technical" },
    { skill_id: "sk_comms", name: "Stakeholder communication", required_level: 3, category: "behavioural" },
  ],
};

beforeEach(() => {
  jar.get.mockReset();
  vi.stubEnv("BCMS_API_URL", "https://api.example");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /job-roles/{id} from BCMS", () => {
  it("asks for the role with the token and reads the reply", async () => {
    const fetchImpl = vi.fn(async () => json({ data: ROLE }));
    const result = await getRole(CONFIG, "tok", "role_42", asFetch(fetchImpl));
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example/api/v1/job-roles/role_42");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer tok");
    expect(init.cache).toBe("no-store");
    expect(result).toEqual({
      ok: true,
      role: {
        id: "role_42",
        title: "Senior Data Engineer",
        departmentId: "dept_1",
        departmentName: "Data Platform",
        status: "published",
        profileVersion: "v3",
        overview: "Builds and runs the data platform.",
        jobDescription: "Owns pipelines end to end.",
        employeeCount: 7,
        updatedAt: "2026-11-30T10:00:00Z",
        isActive: true,
        requirements: [
          { skillId: "sk_sql", name: "SQL", level: 4, levelLabel: null, category: "technical" },
          { skillId: "sk_comms", name: "Stakeholder communication", level: 3, levelLabel: null, category: "behavioural" },
        ],
        coverage: null,
      },
    });
  });

  it("reads the skill profile coverage when BCMS sends it", () => {
    expect(roleFrom({ id: "r1", title: "Analyst", coverage: { approved: 3, total: 5 } })?.coverage).toEqual({ approved: 3, total: 5 });
    expect(roleFrom({ id: "r1", title: "Analyst", coverage: { approved: 6, total: 5 } })?.coverage).toBeNull();
  });

  it("reads camelCase replies, a department name and nested skills", () => {
    const role = roleFrom({
      roleId: "r1",
      name: "Analyst",
      department: "Finance",
      employeeCount: "3",
      skills: [{ skill: { id: "sk_x", name: "Excel", category: "Technical" }, requiredLevel: { level: 2, label: "Developing" } }],
    });
    expect(role).toMatchObject({ id: "r1", title: "Analyst", departmentName: "Finance", departmentId: null, employeeCount: 3 });
    expect(role?.requirements).toEqual([{ skillId: "sk_x", name: "Excel", level: 2, levelLabel: "Developing", category: "technical" }]);
    expect(roleFrom({ id: "r1" })).toBeNull();
  });

  it("maps failures", async () => {
    const call = (status: number) => getRole(CONFIG, "tok", "r1", asFetch(async () => json({ error: { message: "nope" } }, status)));
    expect(await call(404)).toMatchObject({ ok: false, status: 404, message: "That role does not exist in BCMS." });
    expect(await call(401)).toMatchObject({ ok: false, status: 401, code: "SESSION_ENDED" });
    expect(await call(403)).toMatchObject({ ok: false, status: 403, code: "FORBIDDEN" });
    expect(await call(500)).toMatchObject({ ok: false, status: 502, code: "UNAVAILABLE" });
    expect(await getRole(CONFIG, "tok", "r1", asFetch(async () => json({ unexpected: true })))).toMatchObject({ ok: false, status: 502 });
    expect(await getRole(CONFIG, "tok", "r1", asFetch(async () => Promise.reject(new Error("down"))))).toMatchObject({ ok: false, status: 502 });
  });

  it("shapes the role for the role screens", () => {
    const record = roleRecordFrom(roleFrom(ROLE)!);
    expect(record).toMatchObject({ id: "role_42", departmentName: "Data Platform", employeeCount: 7, status: "published", mappedEmployees: [], profileVersions: [] });
    expect(record.technicalSkills).toEqual([{ skillId: "sk_sql", name: "SQL", levelLabel: "Enable", category: "technical" }]);
    expect(record.behaviouralSkills).toEqual(["Stakeholder communication"]);
    expect(roleRecordFrom(roleFrom({ ...ROLE, status: "ARCHIVED" })!).status).toBe("draft");
  });
});

describe("GET /api/bcms/roles/[id]", () => {
  const call = (id = "role_42") => GET(new Request(`http://app/api/bcms/roles/${id}`), { params: Promise.resolve({ id }) });
  const backend = (role: string) => {
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith("/api/v1/auth/me") ? json({ user: { id: "u1", email: "hr@acme.example", role } }) : json({ role: ROLE }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("returns the role to the HR Admin", async () => {
    jar.get.mockReturnValue({ value: "tok" });
    const fetchMock = backend("HR_ADMIN");
    const response = await call();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect((await response.json()).role).toMatchObject({ id: "role_42", title: "Senior Data Engineer" });
    expect(fetchMock.mock.calls.map((c) => c[0])).toContain("https://api.example/api/v1/job-roles/role_42");
  });

  it("refuses everyone else, signed-out people and bad IDs", async () => {
    jar.get.mockReturnValue({ value: "tok" });
    for (const role of ["EMPLOYEE", "LINE_MANAGER", "HRBP", "PLATFORM_SUPER_ADMIN"]) {
      const fetchMock = backend(role);
      expect((await call()).status).toBe(403);
      expect(fetchMock.mock.calls.map((c) => c[0])).not.toContain("https://api.example/api/v1/job-roles/role_42");
    }
    backend("HR_ADMIN");
    expect((await call("../users")).status).toBe(400);
    jar.get.mockReturnValue(undefined);
    expect((await call()).status).toBe(401);
  });

  it("passes on a missing role", async () => {
    jar.get.mockReturnValue({ value: "tok" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => (url.endsWith("/api/v1/auth/me") ? json({ user: { id: "u1", email: "hr@acme.example", role: "HR Admin" } }) : json({}, 404))),
    );
    const response = await call();
    expect(response.status).toBe(404);
    expect((await response.json()).error.message).toBe("That role does not exist in BCMS.");
  });
});

describe("A job role as BCMS returns it", () => {
  // GET /api/v1/job-roles/{id} in the CMS backend: { jobRole } with skills on a 1-7 (SFIA) scale.
  const JOB_ROLE = {
    jobRole: {
      id: "3f6c1e9a-2b7d-4c1e-9f0a-1234567890ab",
      title: "Cyber Security Analyst",
      overview: "Protects the organisation's systems.",
      status: "awaiting_review",
      isActive: true,
      updatedAt: "2026-12-01T09:00:00.000Z",
      department: { id: "d1", name: "Information Technology", shortName: "IT", label: "IT" },
      employeeCount: 4,
      coverage: { approved: 1, total: 2 },
      jobDescription: "Monitors and responds to threats.",
      skills: [
        { id: "s1", skillRef: "SCTY", name: "Information security", category: "technical", requiredLevel: 6, isApproved: true },
        { id: "s2", skillRef: null, name: "Communication", category: "Behavioural", requiredLevel: 3, isApproved: false },
      ],
    },
  };

  it("reads the jobRole reply, keeping SFIA levels above 5", async () => {
    const result = await getRole(CONFIG, "tok", JOB_ROLE.jobRole.id, asFetch(async () => json(JOB_ROLE)));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const record = roleRecordFrom(result.role);
    expect(record).toMatchObject({
      id: JOB_ROLE.jobRole.id,
      title: "Cyber Security Analyst",
      departmentName: "Information Technology",
      status: "awaiting_review",
      employeeCount: 4,
      overview: "Protects the organisation's systems.",
      behaviouralSkills: ["Communication"],
    });
    expect(record.technicalSkills).toEqual([{ skillId: "s1", name: "Information security", levelLabel: "Initiate, influence", category: "technical" }]);
  });

  it("leaves sample role ids such as role-cyber to the sample roles, without asking BCMS", async () => {
    vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
    jar.get.mockReturnValue({ value: "tok" });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await loadLiveRole("role-cyber")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
