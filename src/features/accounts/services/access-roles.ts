import type { BcmsAccessRole, BcmsPermission, CreateAccessRoleInput } from "@/lib/bcms-api";

type Failure = { ok: false; message: string };
const UNREACHABLE: Failure = { ok: false, message: "Could not reach BCMS. Check your connection and try again." };

async function get<T>(url: string, key: string, fallback: string): Promise<{ ok: true; value: T } | Failure> {
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store" });
  } catch {
    return UNREACHABLE;
  }
  const body = (await response.json().catch(() => null)) as (Record<string, unknown> & { error?: { message?: string } }) | null;
  if (response.ok && body && Array.isArray(body[key])) return { ok: true, value: body[key] as T };
  return { ok: false, message: body?.error?.message ?? fallback };
}

/** The organisation's access roles (GET through /api/bcms/access-roles). */
export async function listBcmsAccessRoles(): Promise<{ ok: true; roles: BcmsAccessRole[] } | Failure> {
  const result = await get<BcmsAccessRole[]>("/api/bcms/access-roles", "roles", "Could not load the access roles. Try again.");
  return result.ok ? { ok: true, roles: result.value } : result;
}

/** The permissions an access role can grant (GET through /api/bcms/access-roles/permissions). */
export async function listBcmsPermissions(): Promise<{ ok: true; permissions: BcmsPermission[] } | Failure> {
  const result = await get<BcmsPermission[]>("/api/bcms/access-roles/permissions", "permissions", "Could not load the permissions. Try again.");
  return result.ok ? { ok: true, permissions: result.value } : result;
}

export type AccessRoleField = "name" | "description" | "permissions";

export type CreateAccessRoleReply =
  | { ok: true; role: BcmsAccessRole }
  | { ok: false; message: string; fields: Partial<Record<AccessRoleField, string>> };

/** Creates an access role in BCMS (POST through /api/bcms/access-roles). */
export async function createBcmsAccessRole(input: CreateAccessRoleInput): Promise<CreateAccessRoleReply> {
  let response: Response;
  try {
    response = await fetch("/api/bcms/access-roles", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
  } catch {
    return { ...UNREACHABLE, fields: {} };
  }
  const body = (await response.json().catch(() => null)) as
    | { role?: BcmsAccessRole; error?: { message?: string; fields?: Record<string, string> } }
    | null;
  if (response.ok && body?.role) return { ok: true, role: body.role };
  const fields: Partial<Record<AccessRoleField, string>> = {};
  for (const [path, message] of Object.entries(body?.error?.fields ?? {})) {
    const field = path.split(".")[0];
    if (field === "name" || field === "description" || field === "permissions") fields[field] ??= message;
  }
  return { ok: false, message: body?.error?.message ?? "Could not create the role. Try again.", fields };
}
