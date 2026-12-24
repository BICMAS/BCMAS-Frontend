"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PlusIcon, UploadIcon } from "lucide-react";

import { BcmsProblem, MappingBadge, NativeSelect } from "@/components/bcms/parts";
import { DataTable, type DataTableColumn } from "@/components/shared/data-table";
import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { SearchField } from "@/components/shared/search-field";
import { StatCard } from "@/components/shared/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { query } from "@/lib/bcms-client";
import { useBcms, useCan, useDebounced } from "@/lib/bcms-client/hooks";
import type { Employee, EmployeeList } from "@/lib/bcms-client/types";

import { addEmployee } from "../services/bcms-employees";
import { LiveEmployeeChanges } from "./live-employee-changes";
import { EmployeeFormDialog, useDepartments } from "./live-employee-form";

const PAGE_SIZE = 25;

/** The organisation's employees in BCMS (GET /employees). */
export function LiveEmployeesView() {
  const router = useRouter();
  const canManage = useCan("employees.manage");
  const departments = useDepartments();
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({ departmentId: "", mappingStatus: "", status: "current" });
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [changesVersion, setChangesVersion] = useState(0);
  const term = useDebounced(search.trim());
  const list = useBcms<EmployeeList>(`/employees${query({ search: term, ...filters, page, pageSize: PAGE_SIZE })}`);
  const filter = (key: keyof typeof filters) => (value: string) => {
    setFilters((f) => ({ ...f, [key]: value }));
    setPage(1);
  };
  const data = list.data;
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));

  const columns: DataTableColumn<Employee>[] = [
    {
      id: "name",
      header: "Employee",
      cell: (e) => (
        <div>
          <Link href={`/employees/${e.id}`} className="font-bold text-navy hover:underline" onClick={(event) => event.stopPropagation()}>
            {e.fullName}
          </Link>
          <p className="text-xs text-slate-500">
            {e.employeeCode} · {e.email}
          </p>
        </div>
      ),
    },
    { id: "department", header: "Department", cell: (e) => e.department?.name ?? "—" },
    { id: "role", header: "Job role", cell: (e) => e.jobRole?.title ?? "—" },
    { id: "manager", header: "Line manager", cell: (e) => e.manager?.fullName ?? "—" },
    { id: "mapping", header: "Mapping", cell: (e) => (e.status === "removed" ? <Badge variant="secondary">Removed</Badge> : <MappingBadge status={e.mappingStatus} />) },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Employee Directory"
        description="Everyone in your organisation, the job role they are mapped to and who they report to."
        actions={
          canManage ? (
            <>
              <Link href="/employees/import" className={buttonVariants({ variant: "secondary" })}>
                <UploadIcon aria-hidden /> Import
              </Link>
              <Button type="button" onClick={() => setAdding(true)}>
                <PlusIcon aria-hidden /> Add employee
              </Button>
            </>
          ) : null
        }
      />
      {data ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="Employees" value={String(data.summary.current)} />
          <StatCard label="Aligned" value={String(data.summary.aligned)} />
          <StatCard label="Pending or unmapped" value={String(data.summary.pending + data.summary.unmapped)} />
          <StatCard label="Exceptions" value={String(data.summary.exception)} />
        </div>
      ) : null}

      <LiveEmployeeChanges key={changesVersion} onChanged={list.reload} />

      <div className="flex flex-col gap-3 rounded-xl border border-border-slate bg-white p-4 lg:flex-row">
        <SearchField
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Search by name, email or employee ID…"
          aria-label="Search employees"
        />
        <NativeSelect aria-label="Department" className="lg:w-56" value={filters.departmentId} onChange={(e) => filter("departmentId")(e.target.value)}>
          <option value="">All departments</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.label}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect aria-label="Mapping" className="lg:w-44" value={filters.mappingStatus} onChange={(e) => filter("mappingStatus")(e.target.value)}>
          <option value="">Any mapping</option>
          <option value="aligned">Aligned</option>
          <option value="pending">Pending</option>
          <option value="unmapped">Unmapped</option>
          <option value="exception">Exception</option>
        </NativeSelect>
        <NativeSelect aria-label="Status" className="lg:w-44" value={filters.status} onChange={(e) => filter("status")(e.target.value)}>
          <option value="current">Current</option>
          <option value="removed">Removed</option>
          <option value="all">Everyone</option>
        </NativeSelect>
      </div>

      {list.error ? (
        <BcmsProblem error={list.error} onRetry={list.reload} />
      ) : data ? (
        <DataTable
          columns={columns}
          data={data.employees}
          emptyMessage="No employees match."
          pageIndex={page - 1}
          pageCount={pages}
          onPreviousPage={() => setPage((p) => Math.max(1, p - 1))}
          onNextPage={() => setPage((p) => Math.min(pages, p + 1))}
          totalLabel={`${data.total} ${data.total === 1 ? "person" : "people"} · page ${page} of ${pages}`}
          onRowClick={(e) => router.push(`/employees/${e.id}`)}
        />
      ) : (
        <LoadingSkeleton variant="table" rows={6} />
      )}

      {adding ? (
        <EmployeeFormDialog
          onClose={() => setAdding(false)}
          onSubmit={addEmployee}
          onDone={(outcome) => {
            setAdding(false);
            if (outcome.sentForApproval) setChangesVersion((v) => v + 1);
            else list.reload();
          }}
        />
      ) : null}
    </div>
  );
}
