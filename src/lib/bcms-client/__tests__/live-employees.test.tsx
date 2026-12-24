import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LiveEmployeeImport } from "@/features/employees/components/live-employee-import";
import { LiveEmployeeProfile } from "@/features/employees/components/live-employee-profile";
import { LiveEmployeesView } from "@/features/employees/components/live-employees-view";
import { LiveMappingView } from "@/features/employees/components/live-mapping-view";
import { editParts, importRowsFrom } from "@/features/employees/services/bcms-employees";
import type { Employee } from "@/lib/bcms-client/types";

import { fakeBcms, refuse } from "./fake-bcms";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/employees" }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const ID = "11111111-2222-4333-8444-555555555555";
const ROLE = { id: "22222222-2222-4333-8444-555555555555", title: "Engineer", status: "published" as const, isActive: true, department: { id: "33333333-2222-4333-8444-555555555555", name: "IT" } };
const ADA: Employee = {
  id: ID, employeeCode: "E1", fullName: "Ada Obi", email: "ada@acme.example", mappingStatus: "pending", location: null, startDate: null, removalReason: null, lastWorkingDay: null,
  department: ROLE.department, jobRole: ROLE, manager: null, user: null, status: "current", directReportCount: 0,
};
const LIST = { employees: [ADA], total: 1, page: 1, pageSize: 25, summary: { current: 1, aligned: 0, pending: 1, unmapped: 0, exception: 0 } };
const LISTS = {
  "GET /employees": LIST,
  "GET /org/departments": { departments: [ROLE.department] },
  "GET /job-roles": { jobRoles: [ROLE] },
  "GET /employee-changes": { changes: [], pendingCount: 0 },
  "GET /employee-changes/settings": { enabled: false },
};
const approvalNeeded = () => refuse(409, "APPROVAL_REQUIRED", "Needs approval");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Employees from BCMS", () => {
  it("lists sub-departments under their parent in the department filter", async () => {
    fakeBcms({
      ...LISTS,
      "GET /org/departments": {
        departments: [
          { id: "d3", name: "Networks", parent: { id: "d2", name: "IT" } },
          { id: "d1", name: "Finance", parent: null },
          { id: "d2", name: "IT", parent: null },
        ],
      },
    });
    render(<LiveEmployeesView />);
    const filter = screen.getByRole("combobox", { name: "Department" }) as HTMLSelectElement;
    await waitFor(() => expect(filter.options).toHaveLength(4));
    expect([...filter.options].map((o) => o.textContent)).toEqual(["All departments", "Finance", "IT", "\u00a0\u00a0\u00a0Networks"]);
  });

  it("adds an employee, and checks the form first", async () => {
    const bcms = fakeBcms({ ...LISTS, "POST /employees": { employee: ADA } });
    render(<LiveEmployeesView />);
    expect(await screen.findByText("Ada Obi")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /Add employee/ }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add employee" }));
    expect(within(dialog).getByText("Employee ID is required")).toBeTruthy();
    await userEvent.type(within(dialog).getByLabelText("Employee ID"), "E2");
    await userEvent.type(within(dialog).getByLabelText("Full name"), "Sam Lee");
    await userEvent.type(within(dialog).getByLabelText("Work email"), "Sam@Acme.example");
    await userEvent.selectOptions(within(dialog).getByLabelText("Job role"), ROLE.id);
    await userEvent.click(within(dialog).getByRole("button", { name: "Add employee" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // The role brings its own department.
    expect(bcms.sent("POST", "/employees")[0]!.body).toMatchObject({ employeeCode: "E2", email: "sam@acme.example", jobRoleId: ROLE.id, departmentId: ROLE.department.id });
  });

  it("sends a mapping change for approval when the organisation needs a second person", async () => {
    const bcms = fakeBcms({ [`GET /employees/${ID}`]: { employee: ADA }, "GET /employee-changes": { changes: [] }, [`PATCH /employees/${ID}`]: approvalNeeded, "POST /employee-changes": { change: {} } });
    render(<LiveEmployeeProfile employeeId={ID} />);
    await userEvent.click(await screen.findByRole("button", { name: "Confirm mapping" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Sent for approval"));
    expect(bcms.sent("POST", "/employee-changes")[0]!.body).toEqual({ kind: "mapping", employeeId: ID, data: { mappingStatus: "aligned" } });
  });

  it("only sends what an edit changed, and leaves the department to the job role", () => {
    const input = { employeeCode: "E1", fullName: "Ada Obi-Eze", email: ADA.email, departmentId: null, jobRoleId: null, managerId: null, location: null, startDate: null };
    expect(editParts(ADA, { ...input, departmentId: ROLE.department.id, jobRoleId: ROLE.id })).toEqual({ details: { fullName: "Ada Obi-Eze" }, mapping: {} });
    expect(editParts(ADA, input)).toEqual({ details: { fullName: "Ada Obi-Eze" }, mapping: { jobRoleId: null, departmentId: null } });
  });

  it("confirms several people's mappings and keeps the ones that failed selected", async () => {
    const other = { ...ADA, id: "44444444-2222-4333-8444-555555555555", fullName: "Sam Lee" };
    const bcms = fakeBcms({
      ...LISTS,
      "GET /employees": { ...LIST, employees: [ADA, other], total: 2 },
      [`PATCH /employees/${ID}`]: { employee: ADA },
      [`PATCH /employees/${other.id}`]: () => refuse(422, "JOB_ROLE_INACTIVE", "That job role is deactivated"),
    });
    render(<LiveMappingView title="Mapping Workspace" description="" start="pending" />);
    await screen.findByText("Sam Lee");
    await userEvent.click(screen.getByRole("checkbox", { name: "Select all rows on this page" }));
    await userEvent.click(screen.getByRole("button", { name: "Confirm mapping" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("1 not changed", { description: "That job role is deactivated" }));
    expect(bcms.calls.filter((c) => c.method === "PATCH")).toHaveLength(2);
    expect(screen.getByText("1 selected")).toBeTruthy();
  });

  it("checks an import before adding anyone, and shows the problems by line", async () => {
    const bcms = fakeBcms({ "POST /employees/import": { valid: false, rows: 1, errors: [{ row: 1, field: "department", message: 'No department called "Moon"' }] } });
    const { container } = render(<LiveEmployeeImport />);
    const file = new File(["Employee Code,Full Name,Email,Department\nE9,Zed Ray,zed@acme.example,Moon\n"], "people.csv", { type: "text/csv" });
    await userEvent.upload(container.querySelector<HTMLInputElement>('input[type="file"]')!, file);
    expect(await screen.findByText('No department called "Moon"')).toBeTruthy();
    expect(screen.getByText("Line 2")).toBeTruthy();
    expect(bcms.calls[0]!.body).toMatchObject({ dryRun: true, rows: [{ employeeCode: "E9", department: "Moon" }] });
    expect(screen.queryByRole("button", { name: "Import" })).toBeNull();
  });

  it("names the required columns a file is missing", () => {
    expect(importRowsFrom([{ name: "Ada", team: "IT" }]).missing).toEqual(["employee_code", "email"]);
  });

  it("says when the person's access role does not include employees", async () => {
    fakeBcms({ ...LISTS, "GET /employees": () => refuse(403, "FORBIDDEN", "You need employees.view") });
    render(<LiveEmployeesView />);
    expect(await screen.findByText(/Your access role does not include this/)).toBeTruthy();
  });
});
