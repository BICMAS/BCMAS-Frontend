import { allUsers } from "@/config/mock-users";
import { mockRoles } from "@/features/roles/data/mock-roles";
import type { RoleImportRow } from "@/features/roles/services/role-import";
import type { RoleProfileVersion, RoleRecord } from "@/features/roles/types";
import { mockLatency } from "@/lib/mock/delay";
import type { ProfileLifecycleStatus } from "@/lib/mock/types";
import type { UserPortal } from "@/types";

let rolesState: RoleRecord[] = structuredClone(mockRoles);

export async function listRoles(): Promise<RoleRecord[]> {
  return structuredClone(rolesState);
}

/** Synchronous read for forms. Does not wait. */
export function listRoleRecords(): RoleRecord[] {
  return structuredClone(rolesState);
}

export async function getRole(roleId: string): Promise<RoleRecord | null> {
  return structuredClone(rolesState.find((r) => r.id === roleId) ?? null);
}

export async function createRole(input: {
  title: string;
  departmentId: string;
  departmentName: string;
  overview: string;
}): Promise<RoleRecord> {
  await mockLatency(700);
  const role: RoleRecord = {
    id: `role-${Date.now()}`,
    title: input.title.trim(),
    departmentId: input.departmentId,
    departmentName: input.departmentName,
    employeeCount: 0,
    status: "draft",
    updatedAt: new Date().toISOString().slice(0, 10),
    overview: input.overview.trim(),
    technicalSkills: [],
    behaviouralSkills: [],
    mappedEmployees: [],
    profileVersions: [],
  };
  rolesState = [role, ...rolesState];
  return structuredClone(role);
}

/** Departments a role can belong to: the organisation's, plus any already used by a role. */
export function roleImportDepartments(): Array<{ id: string; name: string }> {
  const found = new Map<string, { id: string; name: string }>();
  for (const d of [...roleDepartments, ...rolesState.map((r) => ({ id: r.departmentId, name: r.departmentName }))]) {
    if (!found.has(d.name.toLowerCase())) found.set(d.name.toLowerCase(), { id: d.id, name: d.name });
  }
  return [...found.values()];
}

/** Creates checked rows from a bulk upload (role-import.ts) as draft roles, ready for profile setup. */
export async function createRolesFromImport(rows: RoleImportRow[]): Promise<RoleRecord[]> {
  await mockLatency(700);
  const today = new Date().toISOString().slice(0, 10);
  const stamp = Date.now();
  const created: RoleRecord[] = rows.map((row, i) => ({
    id: `role-${stamp}-${i + 1}`,
    title: row.title,
    departmentId: row.department.id,
    departmentName: row.department.name,
    employeeCount: 0,
    status: "draft",
    updatedAt: today,
    overview: row.overview,
    technicalSkills: row.technicalSkills.map((s) => ({ ...s })),
    behaviouralSkills: [...row.behaviouralSkills],
    mappedEmployees: [],
    profileVersions: [],
  }));
  rolesState = [...created, ...rolesState];
  return structuredClone(created);
}

export async function deactivateRole(roleId: string): Promise<void> {
  await mockLatency(500);
  rolesState = rolesState.filter((r) => r.id !== roleId);
}

/** HRBPs and line managers build and submit skills profiles; only the HR Admin approves them. */
export function canApproveSkillsProfiles(portal: UserPortal | null | undefined): boolean {
  return portal === "organisation_admin";
}

export class ProfileReviewError extends Error {}

export type ProfileReviewer = { id: string; portal: UserPortal; organisationId: string };

/** HR Admins in the organisation. */
function hrAdminCount(organisationId: string) {
  return allUsers().filter((u) => u.organisationId === organisationId && canApproveSkillsProfiles(u.portal)).length;
}

/** The reviewer submitted this profile themselves. */
export function isOwnSubmission(role: Pick<RoleRecord, "submittedBy">, reviewer: Pick<ProfileReviewer, "id"> | null) {
  return !!reviewer && !!role.submittedBy && role.submittedBy === reviewer.id;
}

/**
 * Why this reviewer may not decide on this profile, or null when they may. Another HR Admin reviews a
 * profile an HR Admin submitted; when they are the organisation's only HR Admin they may review it
 * themselves, and it is recorded as self-approved.
 */
export function profileReviewBlocker(
  role: Pick<RoleRecord, "status" | "submittedBy">,
  reviewer: ProfileReviewer | null,
): string | null {
  if (!reviewer || !canApproveSkillsProfiles(reviewer.portal)) {
    return "Only the HR Admin can approve skills profiles or request changes.";
  }
  if (role.status !== "awaiting_review") return "This profile is not awaiting review.";
  if (isOwnSubmission(role, reviewer) && hrAdminCount(reviewer.organisationId) > 1) {
    return "Another HR Admin must review a profile you submitted.";
  }
  return null;
}

/** Approve (and publish) or return a submitted skills profile. HR Admin only; see profileReviewBlocker. */
export async function reviewSkillsProfile(
  roleId: string,
  decision: "approve" | "request_changes",
  reviewer: ProfileReviewer,
): Promise<RoleRecord> {
  await mockLatency(500);
  const role = rolesState.find((r) => r.id === roleId);
  if (!role) throw new ProfileReviewError("Role not found.");
  const blocker = profileReviewBlocker(role, reviewer);
  if (blocker) throw new ProfileReviewError(blocker);
  const status: ProfileLifecycleStatus = decision === "approve" ? "published" : "changes_requested";
  const self = isOwnSubmission(role, reviewer);
  const today = new Date().toISOString().slice(0, 10);
  const name = allUsers().find((u) => u.id === reviewer.id)?.name ?? "HR Admin";
  const entry: RoleProfileVersion = {
    id: `v-${Date.now()}`,
    version: role.profileVersions[0]?.version ?? "V1.0",
    status,
    changedBy: name,
    changedAt: today,
    summary: `${decision === "approve" ? "Approved and published" : "Changes requested"}${
      self ? ". Self-approved: the reviewer also submitted it and is the only HR Admin" : ""
    }.`,
  };
  rolesState = rolesState.map((r) =>
    r.id === roleId
      ? { ...r, status, updatedAt: today, selfApproved: self && decision === "approve", profileVersions: [entry, ...r.profileVersions] }
      : r,
  );
  return structuredClone(rolesState.find((r) => r.id === roleId)!);
}

export async function saveProfileDraft(
  roleId: string,
  input: { title: string; overview: string; jdText?: string },
  /** The user who submits the profile for review; they may not approve it themselves. */
  submittedBy?: string,
): Promise<RoleRecord | null> {
  await mockLatency(900);
  rolesState = rolesState.map((role) => {
    if (role.id !== roleId) return role;
    return {
      ...role,
      title: input.title.trim() || role.title,
      overview: input.overview.trim() || role.overview,
      status: "awaiting_review",
      submittedBy,
      updatedAt: new Date().toISOString().slice(0, 10),
      technicalSkills:
        role.technicalSkills.length > 0
          ? role.technicalSkills
          : [
              {
                skillId: "skill-cloud",
                name: "Cloud Infrastructure Design",
                levelLabel: "Advanced",
                category: "technical",
              },
            ],
      profileVersions: [
        {
          id: `v-${Date.now()}`,
          version: `V${role.profileVersions.length + 1}.0`,
          status: "awaiting_review",
          changedBy: "AI Assistant",
          changedAt: new Date().toISOString().slice(0, 10),
          summary: input.jdText
            ? "Generated from uploaded / pasted job description."
            : "Draft saved without JD attachment.",
        },
        ...role.profileVersions,
      ],
    };
  });
  return getRole(roleId);
}

export async function restoreProfileVersion(
  roleId: string,
  versionId: string,
): Promise<RoleRecord | null> {
  await mockLatency(600);
  const role = rolesState.find((r) => r.id === roleId);
  const version = role?.profileVersions.find((v) => v.id === versionId);
  if (!role || !version) return null;
  rolesState = rolesState.map((r) =>
    r.id === roleId
      ? {
          ...r,
          status: version.status,
          updatedAt: new Date().toISOString().slice(0, 10),
          profileVersions: [
            {
              ...version,
              id: `v-restore-${Date.now()}`,
              summary: `Restored from ${version.version}`,
              changedAt: new Date().toISOString().slice(0, 10),
              changedBy: "Sarah Jenkins",
            },
            ...r.profileVersions,
          ],
        }
      : r,
  );
  return getRole(roleId);
}

export const roleDepartments = [
  { id: "it", name: "Information Technology" },
  { id: "hr", name: "Human Resources" },
  { id: "finance", name: "Finance & Accounting" },
] as const;
