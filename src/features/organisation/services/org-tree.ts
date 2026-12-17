import { bcmsGet, query, type BcmsReply } from "@/lib/bcms-client";
import type { Employee, EmployeeList, JobRoleSummary } from "@/lib/bcms-client/types";

import type { OrgChartNode } from "../types";

export type DepartmentSummary = { id: string; name: string; roleCount: number; teamSize: number; healthPercent: number };

/** The organisation, its departments and their active job roles. BCMS has no level between a department and its roles. */
export function structureChart(organisation: { id: string; name: string }, departments: DepartmentSummary[], jobRoles: JobRoleSummary[]): OrgChartNode {
  return {
    id: organisation.id,
    name: organisation.name,
    kind: "root",
    subtitle: `${departments.length} ${departments.length === 1 ? "department" : "departments"}`,
    children: departments.map((d) => ({
      id: d.id,
      name: d.name,
      kind: "department",
      employeeCount: d.teamSize,
      roleCount: d.roleCount,
      healthPercent: d.healthPercent,
      children: jobRoles.filter((r) => r.isActive && r.department?.id === d.id).map((r) => ({ id: r.id, name: r.title, kind: "unit", href: `/roles/${r.id}` })),
    })),
  };
}

/** The most BCMS returns at once. */
const PAGE_SIZE = 200;
const AT_ONCE = 4;

/** Every current employee. Any page that fails fails the whole load, so the chart is never missing people unnoticed. */
export async function loadAllEmployees(): Promise<BcmsReply<Employee[]>> {
  const read = (page: number) => bcmsGet<EmployeeList>(`/employees${query({ status: "current", page, pageSize: PAGE_SIZE })}`);
  const first = await read(1);
  if (!first.ok) return first;
  // By id: someone added or removed meanwhile can shift a person onto two pages.
  const people = new Map(first.data.employees.map((e) => [e.id, e]));
  const pages = Math.ceil(first.data.total / PAGE_SIZE);
  for (let next = 2; next <= pages; next += AT_ONCE) {
    const replies = await Promise.all(Array.from({ length: Math.min(AT_ONCE, pages - next + 1) }, (_, i) => read(next + i)));
    for (const reply of replies) {
      if (!reply.ok) return reply;
      for (const e of reply.data.employees) people.set(e.id, e);
    }
  }
  return { ok: true, data: [...people.values()] };
}

export type OrgPerson = {
  employee: Employee;
  reports: OrgPerson[];
  /** Everyone below this person, at any level. */
  teamSize: number;
};

export type OrgTree = {
  /** People with a team and nobody above them, largest team first. */
  top: OrgPerson[];
  /** People with neither a manager nor reports. */
  unplaced: Employee[];
};

/** Who reports to whom, from each employee's manager. Everyone appears exactly once. */
export function orgTreeFrom(employees: Employee[]): OrgTree {
  const known = new Set(employees.map((e) => e.id));
  const reportsOf = new Map<string, Employee[]>();
  const starts: Employee[] = [];
  for (const e of employees) {
    if (e.manager && known.has(e.manager.id)) reportsOf.set(e.manager.id, [...(reportsOf.get(e.manager.id) ?? []), e]);
    else starts.push(e);
  }
  const placed = new Set<string>();
  const place = (employee: Employee): OrgPerson => {
    placed.add(employee.id);
    const reports: OrgPerson[] = [];
    for (const r of reportsOf.get(employee.id) ?? []) if (!placed.has(r.id)) reports.push(place(r));
    return { employee, reports, teamSize: reports.reduce((sum, r) => sum + 1 + r.teamSize, 0) };
  };
  const roots = starts.map(place);
  // BCMS refuses reporting loops, but a change made between two pages could look like one. Nobody is dropped.
  for (const e of employees) if (!placed.has(e.id)) roots.push(place(e));

  const alone = (p: OrgPerson) => p.reports.length === 0 && !p.employee.manager;
  return {
    top: roots.filter((p) => !alone(p)).sort((a, b) => b.teamSize - a.teamSize),
    unplaced: roots.filter(alone).map((p) => p.employee),
  };
}

/** The people who match, with the managers above them so each one keeps their place. */
export function matchingBranches(people: OrgPerson[], matches: (e: Employee) => boolean): OrgPerson[] {
  return people.flatMap((p) => {
    const reports = matchingBranches(p.reports, matches);
    return reports.length || matches(p.employee) ? [{ ...p, reports }] : [];
  });
}
