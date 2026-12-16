"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { BcmsProblem, MappingBadge, NativeSelect } from "@/components/bcms/parts";
import { DataTable, type DataTableColumn } from "@/components/shared/data-table";
import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { SearchField } from "@/components/shared/search-field";
import { Button } from "@/components/ui/button";
import { query } from "@/lib/bcms-client";
import { useBcms, useCan, useDebounced } from "@/lib/bcms-client/hooks";
import type { Employee, EmployeeList, MappingStatus } from "@/lib/bcms-client/types";

import { changeMapping, type MappingPatch } from "../services/bcms-employees";
import { useJobRoles } from "./live-employee-form";

const PAGE_SIZE = 50;

/** Maps employees to job roles, one or many at a time (PATCH /employees/{id}, or a change for approval). */
export function LiveMappingView({ title, description, start }: { title: string; description: string; start: MappingStatus }) {
  const canManage = useCan("employees.manage");
  const jobRoles = useJobRoles();
  const [status, setStatus] = useState<string>(start);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [roleId, setRoleId] = useState("");
  const [progress, setProgress] = useState<string | null>(null);
  const term = useDebounced(search.trim());
  const list = useBcms<EmployeeList>(`/employees${query({ mappingStatus: status, search: term, page, pageSize: PAGE_SIZE })}`);
  const pages = Math.max(1, Math.ceil((list.data?.total ?? 0) / PAGE_SIZE));
  const show = (next: () => void) => {
    next();
    setPage(1);
    setSelected([]);
  };

  async function apply(ids: string[], patch: MappingPatch) {
    let saved = 0;
    let waiting = 0;
    const failed: { id: string; message: string }[] = [];
    for (const id of ids) {
      setProgress(`${saved + waiting + failed.length + 1} of ${ids.length}…`);
      const reply = await changeMapping(id, patch);
      if (!reply.ok) {
        failed.push({ id, message: reply.message });
        // The session ended or BCMS is down: the rest would fail the same way.
        if (reply.status === 401 || reply.status === 0 || reply.status >= 500) break;
      } else if (reply.data.sentForApproval) waiting += 1;
      else saved += 1;
    }
    setProgress(null);
    const done = [saved ? `${saved} saved` : "", waiting ? `${waiting} sent for approval` : ""].filter(Boolean).join(", ");
    if (done) toast.success(done);
    const notDone = ids.length - saved - waiting;
    if (failed.length) toast.error(`${notDone} not changed`, { description: failed[0]!.message });
    setSelected(failed.map((f) => f.id));
    list.reload();
  }

  const columns: DataTableColumn<Employee>[] = [
    {
      id: "name",
      header: "Employee",
      cell: (e) => (
        <div>
          <Link href={`/employees/${e.id}`} className="font-bold text-navy hover:underline">
            {e.fullName}
          </Link>
          <p className="text-xs text-slate-500">{e.employeeCode}</p>
        </div>
      ),
    },
    { id: "department", header: "Department", cell: (e) => e.department?.name ?? "—" },
    {
      id: "role",
      header: "Job role",
      cell: (e) =>
        canManage ? (
          <NativeSelect
            aria-label={`Job role for ${e.fullName}`}
            className="h-9 min-w-48"
            value={e.jobRole?.id ?? ""}
            disabled={progress !== null}
            onChange={(event) => void apply([e.id], { jobRoleId: event.target.value || null })}
          >
            <option value="">Not mapped</option>
            {e.jobRole && !jobRoles.some((r) => r.id === e.jobRole!.id) ? <option value={e.jobRole.id}>{e.jobRole.title}</option> : null}
            {jobRoles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
                {r.department ? ` (${r.department.name})` : ""}
              </option>
            ))}
          </NativeSelect>
        ) : (
          (e.jobRole?.title ?? "—")
        ),
    },
    { id: "status", header: "Mapping", cell: (e) => <MappingBadge status={e.mappingStatus} /> },
    {
      id: "confirm",
      header: "",
      cell: (e) =>
        canManage && e.jobRole && e.mappingStatus !== "aligned" ? (
          <Button type="button" size="sm" variant="secondary" disabled={progress !== null} onClick={() => void apply([e.id], { mappingStatus: "aligned" })}>
            Confirm
          </Button>
        ) : null,
    },
  ];
  const chosen = (list.data?.employees ?? []).filter((e) => selected.includes(e.id));

  return (
    <div className="space-y-6">
      <PageHeader title={title} description={description} />
      <div className="flex flex-col gap-3 rounded-xl border border-border-slate bg-white p-4 sm:flex-row">
        <SearchField value={search} onChange={(e) => show(() => setSearch(e.target.value))} placeholder="Search by name, email or employee ID…" aria-label="Search employees" />
        <NativeSelect aria-label="Mapping" className="sm:w-56" value={status} onChange={(e) => show(() => setStatus(e.target.value))}>
          <option value="">Everyone</option>
          <option value="unmapped">Unmapped</option>
          <option value="pending">Pending confirmation</option>
          <option value="exception">Exceptions</option>
          <option value="aligned">Aligned</option>
        </NativeSelect>
      </div>
      {list.error ? (
        <BcmsProblem error={list.error} onRetry={list.reload} />
      ) : list.data ? (
        <DataTable
          columns={columns}
          data={list.data.employees}
          emptyMessage="Nobody here."
          selectable={canManage}
          selectedIds={selected}
          onSelectionChange={setSelected}
          bulkActions={
            progress ? (
              <p role="status" className="text-sm text-slate-500">
                {progress}
              </p>
            ) : (
              <>
                <NativeSelect aria-label="Job role for everyone selected" className="h-8 w-56 text-xs" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
                  <option value="">Choose a job role…</option>
                  {jobRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.title}
                      {r.department ? ` (${r.department.name})` : ""}
                    </option>
                  ))}
                </NativeSelect>
                <Button type="button" size="sm" disabled={!roleId} onClick={() => void apply(selected, { jobRoleId: roleId })}>
                  Assign role
                </Button>
                <Button type="button" size="sm" variant="secondary" disabled={!chosen.some((e) => e.jobRole)} onClick={() => void apply(chosen.filter((e) => e.jobRole).map((e) => e.id), { mappingStatus: "aligned" })}>
                  Confirm mapping
                </Button>
                <Button type="button" size="sm" variant="secondary" disabled={!chosen.some((e) => e.jobRole)} onClick={() => void apply(chosen.filter((e) => e.jobRole).map((e) => e.id), { mappingStatus: "exception" })}>
                  Mark as exception
                </Button>
              </>
            )
          }
          pageIndex={page - 1}
          pageCount={pages}
          onPreviousPage={() => {
            setPage((p) => Math.max(1, p - 1));
            setSelected([]);
          }}
          onNextPage={() => {
            setPage((p) => Math.min(pages, p + 1));
            setSelected([]);
          }}
          totalLabel={`${list.data.total} ${list.data.total === 1 ? "person" : "people"} · page ${page} of ${pages}`}
        />
      ) : (
        <LoadingSkeleton variant="table" rows={6} />
      )}
    </div>
  );
}
