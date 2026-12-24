import type { Department } from "@/features/organisation/types";

/** BCMS nests departments at most this deep. */
export const MAX_DEPARTMENT_LEVEL = 5;

type Node = Pick<Department, "id" | "name" | "parentId">;

/** Parents first, each followed by its sub-departments, by name at every level. */
export function treeOrder<T extends Node>(departments: T[]): T[] {
  const children = new Map<string | null, T[]>();
  const ids = new Set(departments.map((d) => d.id));
  for (const d of departments) {
    // A parent that is not in the list (or none) puts the department at the top level.
    const parent = d.parentId && ids.has(d.parentId) ? d.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), d]);
  }
  const ordered: T[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null) => {
    for (const d of (children.get(parent) ?? []).sort((a, b) => a.name.localeCompare(b.name))) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      ordered.push(d);
      walk(d.id);
    }
  };
  walk(null);
  // Anything left (a loop BCMS should never send) still shows.
  return [...ordered, ...departments.filter((d) => !seen.has(d.id))];
}

/** The departments above this one, from the top level down. */
export function ancestorsOf<T extends Node>(departments: T[], id: string): T[] {
  const byId = new Map(departments.map((d) => [d.id, d]));
  const chain: T[] = [];
  let parent = byId.get(id)?.parentId ?? null;
  while (parent && byId.has(parent) && chain.length < 10) {
    const d = byId.get(parent)!;
    chain.unshift(d);
    parent = d.parentId ?? null;
  }
  return chain;
}

/** The department's direct sub-departments, by name. */
export function childrenOf<T extends Node>(departments: T[], id: string): T[] {
  return departments.filter((d) => d.parentId === id).sort((a, b) => a.name.localeCompare(b.name));
}

/** The department and everything under it, so it cannot be moved under one of them. */
export function subtreeIds(departments: Node[], id: string): Set<string> {
  const ids = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const d of departments) {
      if (d.parentId && ids.has(d.parentId) && !ids.has(d.id)) {
        ids.add(d.id);
        grew = true;
      }
    }
  }
  return ids;
}

/** Three non-breaking spaces per level: plain spaces would collapse in an <option>. */
const INDENT = "\u00a0\u00a0\u00a0";

/** A department's name indented by how deep it sits, for <option> lists. */
export const indentedName = (name: string, depth: number) => INDENT.repeat(Math.max(0, depth)) + name;

type Listed = { id: string; name: string; parentId?: string | null; parent?: { id: string } | null };

/**
 * Departments in tree order, each with `label`: its name indented under its parent. Takes BCMS's
 * `/org/departments` items (`parent: { id }`) or the app's records (`parentId`).
 */
export function indentedDepartments<T extends Listed>(departments: readonly T[]): (T & { label: string })[] {
  const nodes = departments.map((d) => ({ ...d, parentId: d.parentId ?? d.parent?.id ?? null }));
  return treeOrder(nodes).map((d) => ({ ...d, label: indentedName(d.name, ancestorsOf(nodes, d.id).length) }));
}
