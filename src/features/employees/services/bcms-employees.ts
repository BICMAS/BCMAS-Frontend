import { bcmsSend, type BcmsReply } from "@/lib/bcms-client";
import type { ChangeKind, Employee, EmployeeInput, ImportResult, ImportRow } from "@/lib/bcms-client/types";

/** Whether the change happened at once, or now waits for a second person. */
export type Outcome = { sentForApproval: boolean };

/**
 * Makes a change. When the organisation needs a second person's approval BCMS refuses the direct
 * route (APPROVAL_REQUIRED), so the same change is submitted for approval instead.
 */
async function directOrSubmit(direct: () => Promise<BcmsReply<unknown>>, change: { kind: ChangeKind; employeeId?: string; data: unknown }): Promise<BcmsReply<Outcome>> {
  const reply = await direct();
  if (reply.ok) return { ok: true, data: { sentForApproval: false } };
  if (reply.code !== "APPROVAL_REQUIRED") return reply;
  const submitted = await bcmsSend("POST", "/employee-changes", change);
  return submitted.ok ? { ok: true, data: { sentForApproval: true } } : submitted;
}

export const addEmployee = (input: EmployeeInput) =>
  directOrSubmit(() => bcmsSend("POST", "/employees", input), { kind: "new_employee", data: input });

export const removeEmployee = (id: string, data: { reason: string; lastWorkingDay: string }) =>
  directOrSubmit(() => bcmsSend("POST", `/employees/${id}/remove`, data), { kind: "removal", employeeId: id, data });

export type MappingPatch = { jobRoleId?: string | null; departmentId?: string | null; mappingStatus?: string };

export const changeMapping = (id: string, data: MappingPatch) =>
  directOrSubmit(() => bcmsSend("PATCH", `/employees/${id}`, data), { kind: "mapping", employeeId: id, data });

/** What an edit changes: the person's details, and their place in the organisation (which may need approval). */
export function editParts(current: Employee, next: EmployeeInput): { details: Partial<EmployeeInput>; mapping: MappingPatch } {
  const details: Partial<EmployeeInput> = {};
  if (next.employeeCode !== current.employeeCode) details.employeeCode = next.employeeCode;
  if (next.fullName !== current.fullName) details.fullName = next.fullName;
  if (next.email !== current.email) details.email = next.email;
  if (next.managerId !== (current.manager?.id ?? null)) details.managerId = next.managerId;
  if (next.location !== current.location) details.location = next.location;
  if (next.startDate !== current.startDate) details.startDate = next.startDate;
  const mapping: MappingPatch = {};
  if (next.jobRoleId !== (current.jobRole?.id ?? null)) mapping.jobRoleId = next.jobRoleId;
  // A job role brings its own department, so the department is only sent without one.
  if (!next.jobRoleId && next.departmentId !== (current.department?.id ?? null)) mapping.departmentId = next.departmentId;
  return { details, mapping };
}

export async function editEmployee(current: Employee, next: EmployeeInput): Promise<BcmsReply<Outcome>> {
  const { details, mapping } = editParts(current, next);
  const path = `/employees/${current.id}`;
  const hasDetails = Object.keys(details).length > 0;
  const hasMapping = Object.keys(mapping).length > 0;
  if (!hasDetails && !hasMapping) return { ok: true, data: { sentForApproval: false } };
  // Together first, so either everything is saved or nothing.
  const reply = await bcmsSend("PATCH", path, { ...details, ...mapping });
  if (reply.ok) return { ok: true, data: { sentForApproval: false } };
  if (reply.code !== "APPROVAL_REQUIRED") return reply;
  const submitted = await bcmsSend("POST", "/employee-changes", { kind: "mapping", employeeId: current.id, data: mapping });
  if (!submitted.ok) return submitted;
  if (hasDetails) {
    const saved = await bcmsSend("PATCH", path, details);
    if (!saved.ok) return { ...saved, message: `The job role change was sent for approval, but the other details were not saved: ${saved.message}` };
  }
  return { ok: true, data: { sentForApproval: true } };
}

export const checkImport = (rows: ImportRow[]) => bcmsSend<ImportResult>("POST", "/employees/import", { rows, dryRun: true });
export const importEmployees = (rows: ImportRow[]) =>
  directOrSubmit(() => bcmsSend("POST", "/employees/import", { rows, dryRun: false }), { kind: "import", data: { rows } });

const COLUMNS: Record<keyof ImportRow, string[]> = {
  employeeCode: ["employee_code", "employee code", "employee id", "employee_id", "employeecode", "code"],
  fullName: ["full_name", "full name", "fullname", "name"],
  email: ["email", "email address", "work email"],
  department: ["department", "department name"],
  jobRole: ["job_role", "job role", "jobrole", "role_title", "role title", "role"],
  manager: ["manager", "manager id", "manager_id", "manager email", "line manager"],
  location: ["location", "office"],
  startDate: ["start_date", "start date", "startdate"],
};

export const IMPORT_HEADERS = ["employee_code", "full_name", "email", "department", "job_role", "manager", "location", "start_date"];
export const MAX_IMPORT_ROWS = 2000;

/** Spreadsheet rows (lower-cased headers) in the shape BCMS imports, and the required columns that are missing. */
export function importRowsFrom(sheet: Record<string, string>[]): { rows: ImportRow[]; missing: string[] } {
  const headers = Object.keys(sheet[0] ?? {});
  const header = (field: keyof ImportRow) => COLUMNS[field].find((name) => headers.includes(name));
  const missing = (["employeeCode", "fullName", "email"] as const).filter((field) => !header(field)).map((field) => COLUMNS[field][0]!);
  const rows = sheet.map(
    (line) => Object.fromEntries((Object.keys(COLUMNS) as (keyof ImportRow)[]).map((field) => [field, (line[header(field) ?? ""] ?? "").trim()])) as ImportRow,
  );
  return { rows, missing };
}
