import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { RoleBulkUploadDialog } from "@/features/roles/components/role-bulk-upload-dialog";
import { listRoleRecords, roleImportDepartments } from "@/features/roles/services/mock-roles";
import { roleTemplateSheets, validateRoleRows, type RoleImportContext } from "@/features/roles/services/role-import";
import { frameworkLevels } from "@/features/skills/services/mock-skills";
import { mockSkills } from "@/features/skills/data/mock-skills";

vi.mock("@/lib/mock/delay", () => ({ mockLatency: () => Promise.resolve() }));

const ctx = (): RoleImportContext => ({
  roles: listRoleRecords(),
  departments: roleImportDepartments(),
  skills: mockSkills,
  levels: frameworkLevels(),
});

const row = (over: Record<string, string> = {}) => ({
  role_title: "Data Analyst",
  department: "Information Technology",
  overview: "Turns business data into reports that guide decisions.",
  technical_skills: "",
  behavioural_skills: "",
  ...over,
});

describe("bulk role upload rules", () => {
  it("accepts good rows, with technical skills and levels from the library", () => {
    const { rows, errors } = validateRoleRows(
      [
        row({ technical_skills: "Cloud Infrastructure Design: Proficient", behavioural_skills: "Communication; communication; Teamwork" }),
        row({ role_title: "Payroll Officer", department: "finance", technical_skills: "cloud infrastructure design: 4" }),
        row({ role_title: "Platform Engineer", technical_skills: "Cloud Infrastructure Design: 3 · Proficient" }),
      ],
      ctx(),
    );
    expect(errors).toEqual([]);
    expect(rows[0]).toMatchObject({
      title: "Data Analyst",
      department: { id: "it", name: "Information Technology" },
      technicalSkills: [{ skillId: "skill-cloud", name: "Cloud Infrastructure Design", levelLabel: "Proficient", category: "technical" }],
      behaviouralSkills: ["Communication", "Teamwork"],
    });
    expect(rows[1]!.department.name).toBe("Finance & Accounting");
    expect(rows[1]!.technicalSkills[0]!.levelLabel).toBe("Advanced");
    expect(rows[2]!.technicalSkills[0]!.levelLabel).toBe("Proficient");
  });

  it("refuses the whole file when any row is wrong, naming each problem by row", () => {
    const { rows, errors } = validateRoleRows(
      [
        row(),
        row({ role_title: "", overview: "Short" }),
        row({ department: "Marketing" }),
        row({ role_title: "Data Analyst" }),
        row({ role_title: "Senior Solutions Architect" }),
        row({ role_title: "Tester", technical_skills: "Juggling: Expert; Cloud Infrastructure Design" }),
      ],
      ctx(),
    );
    expect(rows).toEqual([]);
    expect(errors).toEqual([
      "Row 3: role_title is empty; overview needs at least 10 characters.",
      'Row 4: department "Marketing" is not known.',
      'Row 5: "Data Analyst" is repeated (also row 2).',
      'Row 6: "Senior Solutions Architect" already exists in Information Technology.',
      'Row 7: technical skill "Juggling" is not in the Skills Library; give a level for "Cloud Infrastructure Design", e.g. "Cloud Infrastructure Design: Proficient".',
    ]);
  });

  it("needs the template's columns and at least one row", () => {
    expect(validateRoleRows([], ctx()).errors).toEqual(["The file has no role rows."]);
    expect(validateRoleRows([{ title: "X" }], ctx()).errors[0]).toMatch(/Missing columns: role_title, department, overview/);
  });

  it("builds a template whose example rows pass the checks", () => {
    const [roles, reference] = roleTemplateSheets(ctx());
    expect(roles!.columns.map((c) => c.header)).toEqual(["role_title", "department", "overview", "technical_skills", "behavioural_skills"]);
    const records = roles!.rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v ?? "")])));
    expect(validateRoleRows(records, ctx()).errors).toEqual([]);
    expect(reference!.rows.map((r) => r.department)).toContain("Modern Trade");
  });
});

describe("Bulk Upload Roles dialog", () => {
  it("checks the file, previews the roles and creates them as drafts", async () => {
    const onCreated = vi.fn();
    render(<RoleBulkUploadDialog open onOpenChange={() => {}} onCreated={onCreated} />);
    const csv = [
      "role_title,department,overview,technical_skills,behavioural_skills",
      'Data Analyst,Information Technology,"Turns data into reports, every week.",Cloud Infrastructure Design: Proficient,Communication',
      "Payroll Officer,Finance & Accounting,Runs monthly payroll on time.,,",
    ].join("\n");
    await userEvent.upload(screen.getByLabelText("2. Upload the completed file"), new File([csv], "roles.csv", { type: "text/csv" }));
    expect(await screen.findByText("2 roles ready from roles.csv")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Create 2 roles" }));
    const created = onCreated.mock.calls[0]![0];
    expect(created.map((r: { title: string; status: string }) => [r.title, r.status])).toEqual([
      ["Data Analyst", "draft"],
      ["Payroll Officer", "draft"],
    ]);
    expect(listRoleRecords().some((r) => r.title === "Payroll Officer")).toBe(true);
  });

  it("shows the problems and creates nothing when a row is wrong", async () => {
    const onCreated = vi.fn();
    render(<RoleBulkUploadDialog open onOpenChange={() => {}} onCreated={onCreated} />);
    const csv = "role_title,department,overview\nQA Lead,Marketing,Leads testing across products.";
    await userEvent.upload(screen.getByLabelText("2. Upload the completed file"), new File([csv], "bad.csv", { type: "text/csv" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/department "Marketing" is not known/);
    expect((screen.getByRole("button", { name: "Create roles" }) as HTMLButtonElement).disabled).toBe(true);
    expect(onCreated).not.toHaveBeenCalled();
  });
});
