import type { FrameworkLevel, SkillRecord } from "@/features/skills/types";
import { bcmsSend, type BcmsReply } from "@/lib/bcms-client";
import type { SkillCategory } from "@/lib/mock/types";

/**
 * The organisation's skills library and level framework from BCMS (`/api/v1/skills`), in the shapes
 * the Skills Library screens use. BCMS has no per-skill level descriptions, draft status or count of
 * employees, so:
 * - every skill shows the organisation's level framework as its levels;
 * - an inactive skill shows as a draft, and saving a draft makes it inactive;
 * - the employee count and required levels are left empty.
 */

export type BcmsSkill = {
  id: string;
  name: string;
  category: string;
  description: string | null;
  ref?: string | null;
  isActive: boolean;
  /** How many active job roles' skills profiles use the skill. */
  jobRoleCount?: number;
};
export type BcmsFrameworkLevel = { level: number; label: string; description: string; isDefault?: boolean };

export const SKILLS_PATH = "/skills?includeInactive=true";
export const FRAMEWORK_PATH = "/skills/framework";
export const skillPath = (id: string) => `/skills/${encodeURIComponent(id)}`;

/** BCMS's defaults (SFIA's seven levels of responsibility), for Reset defaults. */
export const DEFAULT_FRAMEWORK: BcmsFrameworkLevel[] = [
  { level: 1, label: "Follow", description: "Works under close direction on routine tasks" },
  { level: 2, label: "Assist", description: "Works under routine direction and helps others" },
  { level: 3, label: "Apply", description: "Works under general direction and uses judgement" },
  { level: 4, label: "Enable", description: "Works under broad direction and guides others" },
  { level: 5, label: "Ensure, advise", description: "Is accountable for significant work and advises others" },
  { level: 6, label: "Initiate, influence", description: "Sets direction for an area and influences the organisation" },
  { level: 7, label: "Set strategy, inspire, mobilise", description: "Sets strategy at the highest level" },
];

const CATEGORIES: SkillCategory[] = ["technical", "behavioural", "knowledge"];
const categoryOf = (value: string): SkillCategory => (CATEGORIES.includes(value as SkillCategory) ? (value as SkillCategory) : "knowledge");

export function skillFromBcms(skill: BcmsSkill, framework: BcmsFrameworkLevel[]): SkillRecord {
  return {
    id: skill.id,
    name: skill.name,
    description: skill.description ?? "",
    category: categoryOf(skill.category),
    levelsDefined: framework.length,
    levelsTotal: framework.length,
    roleUsage: skill.jobRoleCount ?? 0,
    requiredLevels: null,
    employeesRequiring: null,
    status: skill.isActive ? "published" : "draft",
    levels: framework.map((l) => ({ id: `level-${l.level}`, level: l.level, label: l.label, description: l.description })),
    usedByRoleIds: [],
  };
}

export function frameworkFromBcms(levels: BcmsFrameworkLevel[]): FrameworkLevel[] {
  return [...levels]
    .sort((a, b) => a.level - b.level)
    .map((l) => ({ id: `level-${l.level}`, rank: l.level, label: l.label, headline: "", description: l.description, tag: "" }));
}

export function frameworkToBcms(levels: FrameworkLevel[]): BcmsFrameworkLevel[] {
  return levels.map((l) => ({ level: l.rank, label: l.label.trim(), description: l.description.trim() }));
}

export type SkillChanges = { name?: string; description?: string; isActive?: boolean };

export const updateSkill = (id: string, changes: SkillChanges) => bcmsSend<{ skill: BcmsSkill }>("PATCH", skillPath(id), changes);

export type NewSkill = { name: string; category: SkillCategory; description: string };

/**
 * A new library skill. BCMS creates it active (published); a draft is then made inactive, as BCMS
 * has no draft status of its own. If that second step fails, the skill is still saved, as published.
 */
export async function createSkill(skill: NewSkill, publish: boolean): Promise<BcmsReply<{ skill: BcmsSkill }>> {
  const created = await bcmsSend<{ skill: BcmsSkill }>("POST", "/skills", skill);
  if (!created.ok || publish) return created;
  const draft = await updateSkill(created.data.skill.id, { isActive: false });
  return draft.ok ? draft : created;
}

/**
 * A copy of the skill, inactive like the sample's draft copy. BCMS refuses a name it already has, so
 * "(Copy)" is followed by a number when needed.
 */
export async function duplicateSkill(skill: SkillRecord): Promise<BcmsReply<{ skill: BcmsSkill }>> {
  let reply: BcmsReply<{ skill: BcmsSkill }> | null = null;
  for (let n = 1; n <= 5; n += 1) {
    const name = n === 1 ? `${skill.name} (Copy)` : `${skill.name} (Copy ${n})`;
    reply = await bcmsSend<{ skill: BcmsSkill }>("POST", "/skills", { name, category: skill.category, description: skill.description });
    if (reply.ok || reply.code !== "SKILL_EXISTS") break;
  }
  if (!reply?.ok) return reply!;
  const inactive = await updateSkill(reply.data.skill.id, { isActive: false });
  return inactive.ok ? inactive : reply;
}

export const saveFramework = (levels: BcmsFrameworkLevel[]) => bcmsSend<{ levels: BcmsFrameworkLevel[] }>("PUT", FRAMEWORK_PATH, { levels });
