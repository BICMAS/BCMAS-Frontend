import type { ProfileLifecycleStatus } from "@/lib/mock/types";

export type RoleSkillRequirement = {
  skillId: string;
  name: string;
  levelLabel: string;
  category: "technical" | "behavioural";
};

export type RoleEmployeeSummary = {
  employeeId: string;
  name: string;
  avatarUrl: string;
  joinedYear: number;
  matchPercent: number;
};

export type RoleProfileVersion = {
  id: string;
  version: string;
  status: ProfileLifecycleStatus;
  changedBy: string;
  changedAt: string;
  summary: string;
};

export type RoleRecord = {
  id: string;
  title: string;
  departmentId: string;
  departmentName: string;
  employeeCount: number;
  status: ProfileLifecycleStatus;
  updatedAt: string;
  overview: string;
  technicalSkills: RoleSkillRequirement[];
  behaviouralSkills: string[];
  mappedEmployees: RoleEmployeeSummary[];
  profileVersions: RoleProfileVersion[];
  lastVerified?: string;
  /** False when the role has been deactivated in BCMS. */
  isActive?: boolean;
  /** From BCMS: accepted skills out of all the skills in the profile. */
  coverage?: { approved: number; total: number } | null;
  /** User id of whoever submitted the profile for review. */
  submittedBy?: string;
  /** Approved by the person who submitted it, allowed only when they are the only HR Admin. */
  selfApproved?: boolean;
};
