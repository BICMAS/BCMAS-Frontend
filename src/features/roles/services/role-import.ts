/**
 * Bulk role upload: the template, and the checks every row must pass before any role is created.
 * All or nothing: one bad row stops the upload, so a file is never half imported.
 */
import type { FrameworkLevel, SkillRecord } from "@/features/skills/types";
import type { WorkbookSheet } from "@/lib/spreadsheet";

import type { RoleRecord, RoleSkillRequirement } from "../types";

export const MAX_ROLE_ROWS = 500;

export const ROLE_TEMPLATE_COLUMNS = [
  { key: "role_title", required: true, example: "Data Analyst", help: "Unique within the department." },
  { key: "department", required: true, example: "Information Technology", help: "A department from the Reference sheet." },
  {
    key: "overview",
    required: true,
    example: "Turns business data into reports and insights that guide decisions across the business.",
    help: "At least 10 characters.",
  },
  {
    key: "technical_skills",
    required: false,
    example: "Cloud Infrastructure Design: Proficient",
    help: "Optional. Skill: Level, separated by ; (skills and levels from the Reference sheet).",
  },
  {
    key: "behavioural_skills",
    required: false,
    example: "Communication; Collaboration",
    help: "Optional. Separated by ;",
  },
] as const;

type ColumnKey = (typeof ROLE_TEMPLATE_COLUMNS)[number]["key"];

export type Department = { id: string; name: string };

export type RoleImportRow = {
  line: number;
  title: string;
  department: Department;
  overview: string;
  technicalSkills: RoleSkillRequirement[];
  behaviouralSkills: string[];
};

export type RoleImportContext = {
  roles: Pick<RoleRecord, "title" | "departmentId">[];
  departments: Department[];
  skills: Pick<SkillRecord, "id" | "name" | "category">[];
  levels: Pick<FrameworkLevel, "rank" | "label">[];
};

const norm = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ");
const list = (text: string | undefined) =>
  (text ?? "")
    .split(/[;\n]/)
    .map((part) => part.trim())
    .filter(Boolean);

export function validateRoleRows(
  records: Record<string, string>[],
  ctx: RoleImportContext,
): { rows: RoleImportRow[]; errors: string[] } {
  const errors: string[] = [];
  if (!records.length) return { rows: [], errors: ["The file has no role rows."] };
  if (records.length > MAX_ROLE_ROWS) {
    return { rows: [], errors: [`The file has ${records.length} rows. Upload at most ${MAX_ROLE_ROWS} at a time.`] };
  }
  const missing = ROLE_TEMPLATE_COLUMNS.filter((c) => c.required && !(c.key in records[0]!)).map((c) => c.key);
  if (missing.length) return { rows: [], errors: [`Missing columns: ${missing.join(", ")}. Use the template.`] };

  const departments = new Map<string, Department>();
  for (const d of ctx.departments) {
    departments.set(norm(d.name), d);
    departments.set(norm(d.id), d);
  }
  const technical = new Map(ctx.skills.filter((s) => s.category === "technical").map((s) => [norm(s.name), s]));
  const levels = new Map<string, Pick<FrameworkLevel, "rank" | "label">>();
  for (const l of ctx.levels) {
    levels.set(norm(l.label), l);
    levels.set(String(l.rank), l);
  }
  const taken = new Set(ctx.roles.map((r) => `${r.departmentId}|${norm(r.title)}`));
  const inFile = new Map<string, number>();
  const rows: RoleImportRow[] = [];

  records.forEach((record, index) => {
    const line = index + 2;
    const value = (key: ColumnKey) => (record[key] ?? "").trim();
    const problems: string[] = [];
    for (const c of ROLE_TEMPLATE_COLUMNS) {
      if (c.required && !value(c.key)) problems.push(`${c.key} is empty`);
    }
    const title = value("role_title");
    if (title && title.length < 2) problems.push("role_title needs at least 2 characters");
    const department = value("department") ? departments.get(norm(value("department"))) : undefined;
    if (value("department") && !department) problems.push(`department "${value("department")}" is not known`);
    const overview = value("overview");
    if (overview && overview.length < 10) problems.push("overview needs at least 10 characters");

    if (title && department) {
      const key = `${department.id}|${norm(title)}`;
      if (taken.has(key)) problems.push(`"${title}" already exists in ${department.name}`);
      else if (inFile.has(key)) problems.push(`"${title}" is repeated (also row ${inFile.get(key)})`);
      else inFile.set(key, line);
    }

    const technicalSkills: RoleSkillRequirement[] = [];
    for (const entry of list(value("technical_skills"))) {
      const split = entry.lastIndexOf(":");
      const name = split > 0 ? entry.slice(0, split) : entry;
      const level = split > 0 ? entry.slice(split + 1) : "";
      const skill = technical.get(norm(name));
      // "Proficient", "3" or "3 · Proficient" (as written on the Reference sheet).
      const found = levels.get(norm(level)) ?? levels.get(norm(level).match(/^\d+/)?.[0] ?? "");
      if (!skill) problems.push(`technical skill "${name.trim()}" is not in the Skills Library`);
      else if (!found) problems.push(`give a level for "${skill.name}", e.g. "${skill.name}: ${ctx.levels[2]?.label ?? "Proficient"}"`);
      else if (technicalSkills.some((s) => s.skillId === skill.id)) problems.push(`"${skill.name}" is listed twice`);
      else technicalSkills.push({ skillId: skill.id, name: skill.name, levelLabel: found.label, category: "technical" });
    }
    // Repeats are dropped; the first spelling is kept.
    const behaviouralSkills = list(value("behavioural_skills")).filter((s, i, all) => all.findIndex((x) => norm(x) === norm(s)) === i);

    if (problems.length) errors.push(`Row ${line}: ${problems.join("; ")}.`);
    else rows.push({ line, title, department: department!, overview, technicalSkills, behaviouralSkills });
  });

  return errors.length ? { rows: [], errors } : { rows, errors };
}

/** The template: a Roles sheet with example rows, and a Reference sheet of allowed values. */
export function roleTemplateSheets(ctx: Pick<RoleImportContext, "departments" | "skills" | "levels">): WorkbookSheet[] {
  const technical = ctx.skills.filter((s) => s.category === "technical").map((s) => s.name);
  const reference = Math.max(ctx.departments.length, technical.length, ctx.levels.length, ROLE_TEMPLATE_COLUMNS.length);
  return [
    {
      sheetName: "Roles",
      columns: ROLE_TEMPLATE_COLUMNS.map((c) => ({
        header: c.key,
        width: c.key === "overview" ? 60 : c.key.endsWith("skills") ? 44 : 28,
        value: (row) => row[c.key] ?? "",
      })),
      rows: [
        Object.fromEntries(ROLE_TEMPLATE_COLUMNS.map((c) => [c.key, c.example])),
        {
          role_title: "Payroll Officer",
          department: ctx.departments.find((d) => d.id === "finance")?.name ?? ctx.departments[0]?.name ?? "",
          overview: "Runs monthly payroll accurately and on time, and answers staff pay queries.",
          technical_skills: "",
          behavioural_skills: "Attention to Detail",
        },
      ],
    },
    {
      sheetName: "Reference",
      columns: [
        { header: "Column", width: 22, value: (r) => r.column },
        { header: "How to fill it", width: 60, value: (r) => r.help },
        { header: "Departments", width: 30, value: (r) => r.department },
        { header: "Technical skills", width: 34, value: (r) => r.skill },
        { header: "Levels", width: 18, value: (r) => r.level },
      ],
      rows: Array.from({ length: reference }, (_, i) => ({
        column: ROLE_TEMPLATE_COLUMNS[i] ? `${ROLE_TEMPLATE_COLUMNS[i].key}${ROLE_TEMPLATE_COLUMNS[i].required ? " *" : ""}` : "",
        help: ROLE_TEMPLATE_COLUMNS[i]?.help ?? "",
        department: ctx.departments[i]?.name ?? "",
        skill: technical[i] ?? "",
        level: ctx.levels[i] ? `${ctx.levels[i].rank} · ${ctx.levels[i].label}` : "",
      })),
    },
  ];
}
