"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ChevronRightIcon } from "lucide-react";

import { BcmsProblem, NativeSelect, Panel } from "@/components/bcms/parts";
import { EmptyState } from "@/components/shared/empty-state";
import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { SearchField } from "@/components/shared/search-field";
import { Button } from "@/components/ui/button";
import type { BcmsReply } from "@/lib/bcms-client";
import type { Employee } from "@/lib/bcms-client/types";
import { cn } from "@/lib/utils";

import { loadAllEmployees, matchingBranches, orgTreeFrom, type OrgPerson } from "../services/org-tree";

/** Who reports to whom, from the line managers of the employees in BCMS. */
export function LiveOrgChart() {
  const [version, setVersion] = useState(0);
  const [reply, setReply] = useState<BcmsReply<Employee[]> | null>(null);
  useEffect(() => {
    let current = true;
    void loadAllEmployees().then((r) => {
      if (current) setReply(r);
    });
    return () => {
      current = false;
    };
  }, [version]);

  return (
    <div className="space-y-6">
      <PageHeader title="Visual Org Chart" description="Who reports to whom, from each employee's line manager." />
      {reply === null ? (
        <LoadingSkeleton variant="table" rows={5} />
      ) : reply.ok ? (
        <Chart employees={reply.data} />
      ) : (
        <BcmsProblem
          error={reply}
          onRetry={() => {
            setReply(null);
            setVersion((v) => v + 1);
          }}
        />
      )}
    </div>
  );
}

function withReports(people: OrgPerson[]): string[] {
  return people.flatMap((p) => (p.reports.length ? [p.employee.id, ...withReports(p.reports)] : []));
}

function Chart({ employees }: { employees: Employee[] }) {
  const tree = useMemo(() => orgTreeFrom(employees), [employees]);
  const [search, setSearch] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [open, setOpen] = useState(() => new Set(tree.top.map((p) => p.employee.id)));

  const departments = useMemo(() => {
    const byId = new Map(employees.flatMap((e) => (e.department ? [[e.department.id, e.department.name] as const] : [])));
    return [...byId].sort((a, b) => a[1].localeCompare(b[1]));
  }, [employees]);

  if (employees.length === 0) return <EmptyState title="No employees yet" description="Add or import employees to see who reports to whom." />;

  const term = search.trim().toLowerCase();
  const filtering = term !== "" || departmentId !== "";
  const matches = (e: Employee) =>
    (!departmentId || e.department?.id === departmentId) && (!term || [e.fullName, e.employeeCode, e.jobRole?.title ?? ""].some((text) => text.toLowerCase().includes(term)));
  const top = filtering ? matchingBranches(tree.top, matches) : tree.top;
  const unplaced = filtering ? tree.unplaced.filter(matches) : tree.unplaced;
  const toggle = (id: string) =>
    setOpen((ids) => {
      const next = new Set(ids);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <>
      <div className="flex flex-col gap-3 rounded-xl border border-border-slate bg-white p-4 lg:flex-row lg:items-center">
        <SearchField value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name, employee ID or job role…" aria-label="Search the org chart" />
        <NativeSelect aria-label="Department" className="lg:w-56" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
          <option value="">All departments</option>
          {departments.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </NativeSelect>
        {filtering ? null : (
          <div className="flex shrink-0 gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => setOpen(new Set(withReports(tree.top)))}>
              Expand all
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => setOpen(new Set())}>
              Collapse all
            </Button>
          </div>
        )}
      </div>

      {top.length === 0 && unplaced.length === 0 ? <EmptyState title="Nobody matches" description="Try another name or department." /> : null}

      {top.length > 0 ? (
        <Panel title="Reporting lines" description={filtering ? "People who match, with the managers above them." : undefined}>
          <div className="overflow-x-auto">
            <ul className="min-w-max space-y-3 pb-1">
              {top.map((p) => (
                <Person key={p.employee.id} person={p} isOpen={(id) => filtering || open.has(id)} toggle={filtering ? null : toggle} matches={filtering ? matches : null} />
              ))}
            </ul>
          </div>
        </Panel>
      ) : null}

      {unplaced.length > 0 ? (
        <Panel title={`No manager set (${unplaced.length})`} description="These people have no line manager and nobody reports to them. Open a person to set their manager.">
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {unplaced.map((e) => (
              <li key={e.id} className="rounded-lg border border-border-slate p-3">
                <Details employee={e} />
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </>
  );
}

type PersonProps = {
  person: OrgPerson;
  isOpen: (id: string) => boolean;
  /** Null while searching: every branch shown is open. */
  toggle: ((id: string) => void) | null;
  /** While searching, who matched. The others are there only to show the reporting line. */
  matches: ((e: Employee) => boolean) | null;
};

function Person({ person, isOpen, toggle, matches }: PersonProps) {
  const { employee, reports, teamSize } = person;
  const open = isOpen(employee.id);
  return (
    <li>
      <div className={cn("flex w-80 items-start gap-2 rounded-lg border border-border-slate bg-white p-3 shadow-card", matches?.(employee) && "border-green-lime")}>
        {toggle && reports.length > 0 ? (
          <button
            type="button"
            aria-expanded={open}
            aria-label={`${employee.fullName}'s direct reports`}
            onClick={() => toggle(employee.id)}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-navy"
          >
            <ChevronRightIcon className={cn("size-4 transition-transform", open && "rotate-90")} aria-hidden />
          </button>
        ) : null}
        <div className="min-w-0">
          <Details employee={employee} />
          {teamSize > 0 ? (
            <p className="mt-1 text-xs font-semibold text-slate-600">
              {employee.directReportCount} direct {employee.directReportCount === 1 ? "report" : "reports"} · {teamSize} in team
            </p>
          ) : null}
        </div>
      </div>
      {open && reports.length > 0 ? (
        <ul className="mt-3 ml-5 space-y-3 border-l-2 border-border-slate pl-5">
          {reports.map((r) => (
            <Person key={r.employee.id} person={r} isOpen={isOpen} toggle={toggle} matches={matches} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function Details({ employee }: { employee: Employee }) {
  return (
    <>
      <Link href={`/employees/${employee.id}`} className="font-bold text-navy hover:underline">
        {employee.fullName}
      </Link>
      <p className="text-xs text-slate-500">{[employee.jobRole?.title ?? "No job role", employee.department?.name].filter(Boolean).join(" · ")}</p>
    </>
  );
}
