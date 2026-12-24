import { cookies } from "next/headers";

import { liveAuthEnabled } from "@/features/authentication/services/live-auth";
import type { Department, ProfileStatus } from "@/features/organisation/types";
import { roleRecordFrom } from "@/features/roles/services/live-role";
import type { RoleRecord } from "@/features/roles/types";
import { bcmsApiConfig, listDepartments, listJobRoles, type BcmsDepartment, type BcmsRole } from "@/lib/bcms-api";

/** A department with its active roles, in the shape the Departments page uses. */
export function departmentRecordFrom(department: BcmsDepartment, roles: RoleRecord[]): Department {
  return {
    id: department.id,
    name: department.name,
    shortName: department.shortName,
    tag: department.isCore ? "core" : null,
    roleCount: department.roleCount,
    teamSize: department.teamSize,
    healthPercent: department.healthPercent,
    parentId: department.parentId,
    level: department.level,
    path: department.path,
    childCount: department.childCount,
    withSubDepartments: department.withSubDepartments,
    roles: roles
      .filter((role) => role.departmentId === department.id && role.isActive !== false)
      .map((role) => ({
        id: role.id,
        title: role.title,
        subtitle: role.overview,
        // This page has no separate "approved" badge.
        status: (role.status === "approved" ? "published" : role.status) as ProfileStatus,
        employeeCount: role.employeeCount,
        icon: "briefcase",
      })),
  };
}

/** Job roles with their department's name, which BCMS may leave out of the role itself. */
function roleRecords(roles: BcmsRole[], departments: BcmsDepartment[]): RoleRecord[] {
  const names = new Map(departments.map((d) => [d.id, d.name]));
  return roles.map((role) => {
    const record = roleRecordFrom(role);
    return { ...record, departmentName: role.departmentName ?? names.get(record.departmentId) ?? record.departmentName };
  });
}

export type LoadedStructure =
  | { ok: true; departments: Department[]; roles: RoleRecord[] }
  | { ok: false; status: number; message: string };

/**
 * The departments and job roles from BCMS when the app signs in live, or null when it does not, so
 * the caller uses the sample organisation.
 */
export async function loadLiveStructure(): Promise<LoadedStructure | null> {
  if (!liveAuthEnabled()) return null;
  const config = bcmsApiConfig();
  if (!config.baseUrl) return null;
  const token = (await cookies()).get(config.sessionCookie)?.value;
  if (!token) return { ok: false, status: 401, message: "Sign in with BCMS to continue." };
  const [departments, jobRoles] = await Promise.all([listDepartments(config, token), listJobRoles(config, token)]);
  if (!departments.ok) return { ok: false, status: departments.status, message: departments.message };
  if (!jobRoles.ok) return { ok: false, status: jobRoles.status, message: jobRoles.message };
  const roles = roleRecords(jobRoles.roles, departments.departments);
  return { ok: true, departments: departments.departments.map((d) => departmentRecordFrom(d, roles)), roles };
}
