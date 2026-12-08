import { cookies } from "next/headers";

import { liveAuthEnabled } from "@/features/authentication/services/live-auth";
import type { RoleRecord } from "@/features/roles/types";
import { bcmsApiConfig, getRole as getBcmsRole, type BcmsRole } from "@/lib/bcms-api";
import { PROFILE_STATUS_LABELS, type ProfileLifecycleStatus } from "@/lib/mock/types";

const LEVEL_LABELS = ["Foundation", "Developing", "Proficient", "Advanced", "Expert"];

const lifecycle = (status: string | null): ProfileLifecycleStatus =>
  status && status in PROFILE_STATUS_LABELS ? (status as ProfileLifecycleStatus) : "draft";

/** A BCMS role in the shape the role screens use. BCMS does not send mapped employees or profile history here. */
export function roleRecordFrom(role: BcmsRole): RoleRecord {
  const skills = role.requirements.map((r) => ({
    skillId: r.skillId,
    name: r.name ?? r.skillId,
    levelLabel: r.levelLabel ?? (r.level ? LEVEL_LABELS[r.level - 1]! : "Not set"),
    category: r.category,
  }));
  return {
    id: role.id,
    title: role.title,
    departmentId: role.departmentId ?? "",
    departmentName: role.departmentName ?? "No department",
    employeeCount: role.employeeCount ?? 0,
    status: lifecycle(role.status),
    updatedAt: role.updatedAt ?? "",
    overview: role.overview ?? role.jobDescription ?? "",
    technicalSkills: skills.filter((s) => s.category === "technical"),
    behaviouralSkills: skills.filter((s) => s.category === "behavioural").map((s) => s.name),
    mappedEmployees: [],
    profileVersions: [],
  };
}

export type LoadedRole = { ok: true; role: RoleRecord } | { ok: false; status: number; message: string };

/**
 * The role from BCMS when the app signs in live (`GET /api/v1/roles/{role_id}` with the session's token),
 * or null when it does not, so the caller falls back to the sample roles.
 */
export async function loadLiveRole(roleId: string): Promise<LoadedRole | null> {
  if (!liveAuthEnabled()) return null;
  const config = bcmsApiConfig();
  if (!config.baseUrl) return null;
  const token = (await cookies()).get(config.sessionCookie)?.value;
  if (!token) return { ok: false, status: 401, message: "Sign in with BCMS to continue." };
  const result = await getBcmsRole(config, token, roleId);
  return result.ok ? { ok: true, role: roleRecordFrom(result.role) } : { ok: false, status: result.status, message: result.message };
}
