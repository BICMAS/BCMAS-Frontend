import type { FrameworkLevel, SkillRecord } from "@/features/skills/types";
import { bcmsSend, type BcmsReply } from "@/lib/bcms-client";
import type { SkillCategory } from "@/lib/mock/types";

/**
 * The organisation's skills library and level framework from BCMS (`/api/v1/skills`), in the shapes
 * the Skills Library screens use. A skill is a draft, published or retired (retired skills are not
 * shown). It can describe its own levels; a level it doesn't describe shows the organisation's
 * framework. BCMS also says how many employees hold a role that needs the skill, and the levels
 * those roles require.
 */

export type BcmsSkillStatus = "draft" | "published" | "retired";
export type BcmsSkillLevel = { level: number; label: string; description: string; indicators?: string[] };

export type BcmsSkill = {
  id: string;
  name: string;
  category: string;
  description: string | null;
  ref?: string | null;
  isActive: boolean;
  /** Missing from an older BCMS, where an inactive skill stands for a draft. */
  status?: BcmsSkillStatus;
  /** The skill's own level descriptions; [] when it uses the framework's. */
  levels?: BcmsSkillLevel[];
  /** How many active job roles' skills profiles use the skill. */
  jobRoleCount?: number;
  /** Current employees whose job role needs the skill. */
  employeeCount?: number;
  /** The levels those roles require, or null when none sets one. */
  requiredLevels?: { min: number; max: number } | null;
};
export type BcmsFrameworkLevel = { level: number; label: string; description: string; isDefault?: boolean };

/** Two (or more) skills that may be the same skill under different names. */
export type BcmsDuplicatePair = { skills: { id: string; name: string; status?: string }[]; reason: string; score: number };

export const SKILLS_PATH = "/skills?includeInactive=true";
export const FRAMEWORK_PATH = "/skills/framework";
export const skillPath = (id: string) => `/skills/${encodeURIComponent(id)}`;
export const DUPLICATES_PATH = "/skills/duplicates";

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

export const statusOf = (skill: BcmsSkill): BcmsSkillStatus => skill.status ?? (skill.isActive ? "published" : "draft");

/** A retired skill is no longer used, so the library leaves it out. */
export const isShown = (skill: BcmsSkill) => statusOf(skill) !== "retired";

export function skillFromBcms(skill: BcmsSkill, framework: BcmsFrameworkLevel[]): SkillRecord {
  const own = new Map((skill.levels ?? []).map((l) => [l.level, l]));
  return {
    id: skill.id,
    name: skill.name,
    description: skill.description ?? "",
    category: categoryOf(skill.category),
    levelsDefined: framework.filter((l) => own.has(l.level)).length,
    levelsTotal: framework.length,
    roleUsage: skill.jobRoleCount ?? 0,
    requiredLevels: skill.requiredLevels ?? null,
    employeesRequiring: skill.employeeCount ?? null,
    status: statusOf(skill) === "published" ? "published" : "draft",
    levels: framework.map((l) => {
      const mine = own.get(l.level);
      return {
        id: `level-${l.level}`,
        level: l.level,
        label: mine?.label || l.label,
        description: mine?.description || l.description,
      };
    }),
    usedByRoleIds: [],
  };
}

/**
 * The skill's own levels to save: the levels that now differ from the framework, plus the ones it
 * already had (keeping their indicators). The rest keep following the framework.
 */
export function levelsToSave(
  edited: { level: number; label: string; description: string }[],
  framework: BcmsFrameworkLevel[],
  current: BcmsSkillLevel[] = [],
): BcmsSkillLevel[] {
  const base = new Map(framework.map((l) => [l.level, l]));
  const had = new Map(current.map((l) => [l.level, l]));
  return edited
    .filter((l) => {
      const f = base.get(l.level);
      return had.has(l.level) || !f || f.label.trim() !== l.label.trim() || f.description.trim() !== l.description.trim();
    })
    .map((l) => ({
      level: l.level,
      label: l.label.trim(),
      description: l.description.trim(),
      indicators: had.get(l.level)?.indicators ?? [],
    }));
}

export function frameworkFromBcms(levels: BcmsFrameworkLevel[]): FrameworkLevel[] {
  return [...levels]
    .sort((a, b) => a.level - b.level)
    .map((l) => ({ id: `level-${l.level}`, rank: l.level, label: l.label, headline: "", description: l.description, tag: "" }));
}

export function frameworkToBcms(levels: FrameworkLevel[]): BcmsFrameworkLevel[] {
  return levels.map((l) => ({ level: l.rank, label: l.label.trim(), description: l.description.trim() }));
}

export type SkillChanges = { name?: string; description?: string; status?: BcmsSkillStatus; levels?: BcmsSkillLevel[] };

export const updateSkill = (id: string, changes: SkillChanges) => bcmsSend<{ skill: BcmsSkill }>("PATCH", skillPath(id), changes);

export type NewSkill = { name: string; category: SkillCategory; description: string };

/** A new library skill, saved as a draft or published. */
export const createSkill = (skill: NewSkill, publish: boolean): Promise<BcmsReply<{ skill: BcmsSkill }>> =>
  bcmsSend<{ skill: BcmsSkill }>("POST", "/skills", { ...skill, status: publish ? "published" : "draft" });

/**
 * A draft copy of the skill, with its own levels. BCMS refuses a name it already has, so "(Copy)"
 * is followed by a number when needed.
 */
export async function duplicateSkill(skill: SkillRecord, levels: BcmsSkillLevel[] = []): Promise<BcmsReply<{ skill: BcmsSkill }>> {
  let reply: BcmsReply<{ skill: BcmsSkill }> | null = null;
  for (let n = 1; n <= 5; n += 1) {
    const name = n === 1 ? `${skill.name} (Copy)` : `${skill.name} (Copy ${n})`;
    reply = await bcmsSend<{ skill: BcmsSkill }>("POST", "/skills", {
      name,
      category: skill.category,
      description: skill.description,
      status: "draft",
      ...(levels.length ? { levels } : {}),
    });
    if (reply.ok || reply.code !== "SKILL_EXISTS") break;
  }
  return reply!;
}

export const saveFramework = (levels: BcmsFrameworkLevel[]) => bcmsSend<{ levels: BcmsFrameworkLevel[] }>("PUT", FRAMEWORK_PATH, { levels });
