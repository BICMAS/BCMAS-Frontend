import { bcmsSend } from "@/lib/bcms-client";
import { readSpreadsheetRows } from "@/lib/spreadsheet";

import type { OrgUploadRecord } from "../types";

/** What `POST /org/import` takes: departments by name, and job roles with their department's name. */
export type StructureImport = { departments: { name: string }[]; jobRoles: { title: string; department: string }[] };
type ImportReply = { valid: boolean; departments: { created: number; existing: number }; jobRoles: { created: number; existing: number } };
type ImportProblem = { sheet?: string; row?: number; field?: string; message?: string };

const pick = (row: Record<string, string>, keys: string[]) => keys.map((k) => row[k]?.trim() ?? "").find(Boolean) ?? "";

/**
 * The template's rows (department_name, role_title; department_id and parent_id are not used by BCMS)
 * as BCMS's import. Each department once, in the order it first appears. A string is the problem.
 */
export function structureFrom(rows: Record<string, string>[]): StructureImport | string {
  const departments: { name: string }[] = [];
  const seen = new Set<string>();
  const jobRoles: { title: string; department: string }[] = [];
  for (const row of rows) {
    const department = pick(row, ["department_name", "department"]);
    const title = pick(row, ["role_title", "role", "job_role"]);
    if (!department) continue;
    if (!seen.has(department.toLowerCase())) {
      seen.add(department.toLowerCase());
      departments.push({ name: department });
    }
    if (title) jobRoles.push({ title, department });
  }
  if (!departments.length) return "The file has no departments. Fill in the department_name column of the template.";
  return { departments, jobRoles };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "Row 3 of the roles: There is no department called "Ops"". */
function problemText(p: ImportProblem) {
  const where = p.row ? `Row ${p.row} of the ${p.sheet === "jobRoles" ? "roles" : "departments"}: ` : "";
  return `${where}${p.message ?? "Check this row."}`;
}

export type ImportResult = { ok: boolean; message: string; record: OrgUploadRecord };

/** Reads the file and imports its departments and roles into BCMS. BCMS imports nothing if any row has a problem. */
export async function importOrgStructure(file: File): Promise<ImportResult> {
  const record = (status: OrgUploadRecord["status"]): OrgUploadRecord => ({ id: `up-${Date.now()}`, fileName: file.name, status, relativeTime: "Just now" });
  if (file.name.toLowerCase().endsWith(".xls")) {
    return { ok: false, message: "Save the file as .xlsx or .csv, then upload it again.", record: record("failed") };
  }
  let rows: Record<string, string>[];
  try {
    rows = await readSpreadsheetRows(file);
  } catch {
    return { ok: false, message: "That file could not be read. Use the structure template.", record: record("failed") };
  }
  const body = structureFrom(rows);
  if (typeof body === "string") return { ok: false, message: body, record: record("failed") };

  const reply = await bcmsSend<ImportReply>("POST", "/org/import", body);
  if (!reply.ok) {
    const problems = (reply.details as { errors?: ImportProblem[] } | null)?.errors;
    const first = problems?.[0] ? problemText(problems[0]) : Object.values(reply.fields)[0];
    return { ok: false, message: first ? `${reply.message}. ${first}` : reply.message, record: record("failed") };
  }
  const { departments: d, jobRoles: r } = reply.data;
  const existing = d.existing + r.existing;
  return {
    ok: true,
    message: `Imported ${plural(d.created, "department")} and ${plural(r.created, "role")}${existing ? ` (${existing} already there)` : ""}.`,
    record: record("completed"),
  };
}
