import type { BcmsDepartment, BcmsRole, DepartmentInput, JobRoleInput, JobRolePatch } from "@/lib/bcms-api";

/** Department and job-role changes in BCMS, through this app's /api/bcms routes. */

type Failure = { ok: false; message: string; fields: Record<string, string> };
type Reply<T> = { ok: true; body: T } | Failure;

async function send<T>(url: string, method: "POST" | "PATCH" | "DELETE", input?: unknown): Promise<Reply<T>> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      ...(input === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(input) }),
    });
  } catch {
    return { ok: false, message: "Could not reach BCMS. Reload the page to see whether the change was saved.", fields: {} };
  }
  const body = (await response.json().catch(() => null)) as (T & { error?: { message?: string; fields?: Record<string, string> } }) | null;
  if (response.ok && body) return { ok: true, body };
  return { ok: false, message: body?.error?.message ?? "BCMS could not save the change. Try again.", fields: body?.error?.fields ?? {} };
}

const department = (id: string) => `/api/bcms/departments/${encodeURIComponent(id)}`;
const jobRole = (id: string) => `/api/bcms/roles/${encodeURIComponent(id)}`;

export const createBcmsDepartment = (input: DepartmentInput) =>
  send<{ department: BcmsDepartment | null }>("/api/bcms/departments", "POST", input);
export const updateBcmsDepartment = (id: string, input: DepartmentInput) =>
  send<{ department: BcmsDepartment | null }>(department(id), "PATCH", input);
export const deleteBcmsDepartment = (id: string) => send<{ deleted: true }>(department(id), "DELETE");

export const createBcmsJobRole = (input: JobRoleInput) => send<{ role: BcmsRole | null }>("/api/bcms/roles", "POST", input);
export const updateBcmsJobRole = (id: string, patch: JobRolePatch) => send<{ role: BcmsRole | null }>(jobRole(id), "PATCH", patch);
export const deleteBcmsJobRole = (id: string) => send<{ deleted: true }>(jobRole(id), "DELETE");

/** Downloads the departments as a CSV file. */
export async function downloadBcmsDepartments(): Promise<{ ok: true; fileName: string } | { ok: false; message: string }> {
  const failed = { ok: false, message: "Could not export the departments. Try again." } as const;
  try {
    const response = await fetch("/api/bcms/departments/export", { cache: "no-store" });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      return { ok: false, message: body?.error?.message ?? failed.message };
    }
    const fileName = /filename="?([\w.-]+)/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "departments.csv";
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { ok: true, fileName };
  } catch {
    return failed;
  }
}
