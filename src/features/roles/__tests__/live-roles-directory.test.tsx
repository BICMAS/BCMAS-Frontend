import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getMockUser } from "@/config/mock-users";
import { RoleBulkUploadDialog } from "@/features/roles/components/role-bulk-upload-dialog";
import { RolesDirectoryView } from "@/features/roles/components/roles-directory-view";
import type { RoleRecord } from "@/features/roles/types";
import { DEFAULT_FRAMEWORK } from "@/features/skills/services/live-skills";
import { fakeBcms, refuse, type Call } from "@/lib/bcms-client/__tests__/fake-bcms";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }), usePathname: () => "/roles" }));
vi.mock("@/features/talent/use-hydrated-user", () => ({ useHydratedUser: () => getMockUser("user-sarah") }));

beforeEach(() => {
  push.mockReset();
  refresh.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

const IT = "d0000000-0000-4000-8000-000000000001";
const FIN = "d0000000-0000-4000-8000-000000000002";
const ROLE = "e0000000-0000-4000-8000-000000000001";
const DEPARTMENTS = [
  { id: IT, name: "Information Technology" },
  { id: FIN, name: "Finance" },
];
const role = (over: Partial<RoleRecord> = {}): RoleRecord => ({
  id: ROLE,
  title: "Data Engineer",
  departmentId: IT,
  departmentName: "Information Technology",
  employeeCount: 2,
  status: "draft",
  updatedAt: "2026-12-20T00:00:00Z",
  overview: "",
  technicalSkills: [],
  behaviouralSkills: [],
  mappedEmployees: [],
  profileVersions: [],
  isActive: true,
  coverage: { approved: 6, total: 8 },
  ...over,
});
const employee = (id: string, fullName: string, mappingStatus: string) => ({ id, fullName, employeeCode: `EMP-${id}`, mappingStatus });

describe("Roles Directory from BCMS", () => {
  it("shows each role's skill profile coverage from BCMS", () => {
    render(<RolesDirectoryView initialRoles={[role(), role({ id: "e0000000-0000-4000-8000-000000000002", title: "Payroll Officer", coverage: { approved: 0, total: 0 } })]} liveDepartments={DEPARTMENTS} />);
    expect(within(screen.getByRole("link", { name: "Data Engineer" }).closest("tr")!).getByText("6/8")).toBeTruthy();
    expect(within(screen.getByRole("link", { name: "Payroll Officer" }).closest("tr")!).getByText("Not started")).toBeTruthy();
  });

  it("lists who is counted in a role, and the unmapped people in its department, from BCMS", async () => {
    const bcms = fakeBcms({
      "GET /employees": (call: Call) =>
        call.path.includes("jobRoleId=")
          ? { employees: [employee("a1", "Ada Obi", "aligned"), employee("a2", "Tunde Bello", "pending")], total: 2, page: 1, pageSize: 200 }
          : { employees: [employee("a3", "Kemi Ade", "unmapped")], total: 1, page: 1, pageSize: 200 },
    });
    render(<RolesDirectoryView initialRoles={[role()]} liveDepartments={DEPARTMENTS} />);
    await userEvent.click(screen.getByRole("button", { name: /^2 employees in Data Engineer/ }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("link", { name: "Ada Obi" })).toBeTruthy();
    expect(within(dialog).getByText("Mapping pending")).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: "Kemi Ade" })).toBeTruthy();
    expect(bcms.calls.map((c) => c.path).sort()).toEqual([
      `/employees?departmentId=${IT}&mappingStatus=unmapped&pageSize=200`,
      `/employees?jobRoleId=${ROLE}&pageSize=200`,
    ]);
  });
});

describe("Bulk Upload Roles to BCMS", () => {
  const SKILLS = {
    skills: [
      { id: "s1", name: "Data Pipelines", category: "technical", description: "", isActive: true, status: "published" },
      { id: "s2", name: "Old Tool", category: "technical", description: "", isActive: false, status: "draft" },
    ],
  };
  const upload = async (csv: string) =>
    userEvent.upload(screen.getByLabelText("2. Upload the completed file"), new File([csv], "roles.csv", { type: "text/csv" }));
  const HEADER = "role_title,department,overview,technical_skills,behavioural_skills";

  it("checks the file against BCMS's roles, departments and published skills, then creates them in one go", async () => {
    const onCreated = vi.fn();
    const bcms = fakeBcms({
      "GET /skills": SKILLS,
      "GET /skills/framework": { levels: DEFAULT_FRAMEWORK },
      "POST /job-roles/bulk": (call: Call) => ({ jobRoles: [], created: (call.body as { roles: unknown[] }).roles.length }),
    });
    render(<RoleBulkUploadDialog open onOpenChange={() => {}} onCreated={onCreated} live={{ roles: [role()], departments: DEPARTMENTS }} />);
    await upload([HEADER, "Analytics Engineer,Information Technology,Builds the data models we report from.,Data Pipelines: Apply,Teamwork", "Payroll Officer,Finance,Runs monthly payroll on time.,,"].join("\n"));
    await userEvent.click(await screen.findByRole("button", { name: "Create 2 roles" }));
    expect(bcms.sent("POST", "/job-roles/bulk")[0]!.body).toEqual({
      roles: [
        {
          title: "Analytics Engineer",
          departmentId: IT,
          overview: "Builds the data models we report from.",
          skills: [
            { name: "Data Pipelines", category: "technical", requiredLevel: 3 },
            { name: "Teamwork", category: "behavioural" },
          ],
        },
        { title: "Payroll Officer", departmentId: FIN, overview: "Runs monthly payroll on time.", skills: [] },
      ],
    });
    expect(onCreated).toHaveBeenCalledWith([]);
  });

  it("refuses a role BCMS already has, and a skill that is only a draft, before sending anything", async () => {
    const bcms = fakeBcms({ "GET /skills": SKILLS, "GET /skills/framework": { levels: DEFAULT_FRAMEWORK } });
    render(<RoleBulkUploadDialog open onOpenChange={() => {}} onCreated={vi.fn()} live={{ roles: [role()], departments: DEPARTMENTS }} />);
    await upload([HEADER, "Data Engineer,Information Technology,Moves data between systems.,Old Tool: Apply,"].join("\n"));
    const alert = (await screen.findByRole("alert")).textContent;
    expect(alert).toContain('"Data Engineer" already exists in Information Technology');
    expect(alert).toContain('technical skill "Old Tool" is not in the Skills Library');
    expect(bcms.sent("POST", "/job-roles/bulk")).toHaveLength(0);
  });

  it("shows BCMS's reason when it refuses the upload", async () => {
    fakeBcms({
      "GET /skills": SKILLS,
      "GET /skills/framework": { levels: DEFAULT_FRAMEWORK },
      "POST /job-roles/bulk": refuse(422, "ROLES_INVALID", "1 of 1 rows have problems. Nothing was created.", {
        rows: [{ row: 1, title: "QA Lead", problems: ['"Teamwork" is not in the skills library'] }],
      }),
    });
    const onCreated = vi.fn();
    render(<RoleBulkUploadDialog open onOpenChange={() => {}} onCreated={onCreated} live={{ roles: [], departments: DEPARTMENTS }} />);
    await upload([HEADER, "QA Lead,Information Technology,Leads testing across products.,,Teamwork"].join("\n"));
    await userEvent.click(await screen.findByRole("button", { name: "Create 1 role" }));
    expect(await screen.findByText('Row 2: "Teamwork" is not in the skills library.')).toBeTruthy();
    expect(onCreated).not.toHaveBeenCalled();
  });
});
