"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import {
  BanIcon,
  LayoutGridIcon,
  ListIcon,
  PenLineIcon,
  PlusIcon,
  RotateCcwIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { toast } from "sonner";

import { DataTable, type DataTableColumn } from "@/components/shared/data-table";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { SearchField } from "@/components/shared/search-field";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ConfirmDialog, type Confirmation } from "@/features/organisation/components/confirm-dialog";
import { OrgMetricCard } from "@/features/organisation/components/org-metric-card";
import { deleteBcmsJobRole, updateBcmsJobRole } from "@/features/organisation/services/bcms-structure";
import type { OrgMetric } from "@/features/organisation/types";
import { CreateRoleDialog } from "@/features/roles/components/create-role-dialog";
import { RoleBulkUploadDialog } from "@/features/roles/components/role-bulk-upload-dialog";
import { RoleEmployeesDialog } from "@/features/roles/components/role-employees-dialog";
import { skillCoverage } from "@/features/roles/data/role-insights";
import { useHydratedUser } from "@/features/talent/use-hydrated-user";
import { ProfileStatusLegend, RoleStatusBadge } from "@/features/roles/components/role-status-badge";
import { deactivateRole } from "@/features/roles/services/mock-roles";
import type { RoleRecord } from "@/features/roles/types";
import { useListQuery } from "@/hooks/use-list-query";
import { cn } from "@/lib/utils";

const SAMPLE_DEPARTMENTS = [
  { id: "it", name: "IT" },
  { id: "hr", name: "HR" },
  { id: "finance", name: "Finance" },
];

/** Status filter value applied when each summary card is clicked. */
const METRIC_STATUS_FILTER: Record<string, string> = {
  total: "all",
  approved: "approved,published",
  awaiting: "awaiting_review",
  unprofiled: "draft",
};

type RolesDirectoryViewProps = {
  initialRoles: RoleRecord[];
  /** Pre-selected status filter, e.g. from `/roles?status=approved`. */
  initialStatus?: string;
  /** BCMS's departments. With them the roles are BCMS's too: changes are saved there and the page reloads its data. */
  liveDepartments?: ReadonlyArray<{ id: string; name: string }>;
};

export function RolesDirectoryView({
  initialRoles,
  initialStatus,
  liveDepartments,
}: RolesDirectoryViewProps) {
  const router = useRouter();
  const live = liveDepartments !== undefined;
  const [sampleRoles, setRoles] = useState(initialRoles);
  const [showInactive, setShowInactive] = useState(false);
  const [editing, setEditing] = useState<RoleRecord | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const roles = useMemo(
    () => (live ? initialRoles.filter((r) => showInactive || r.isActive !== false) : sampleRoles),
    [live, initialRoles, sampleRoles, showInactive],
  );
  const [view, setView] = useState<"table" | "grid">("table");
  const [createOpen, setCreateOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [deactivateTarget, setDeactivateTarget] = useState<RoleRecord | null>(
    null,
  );
  const [employeesRole, setEmployeesRole] = useState<RoleRecord | null>(null);
  const user = useHydratedUser();
  // HR Admin additions: skill profile coverage and who is behind each employee count.
  const isOrgAdmin = user?.portal === "organisation_admin";

  const summaryMetrics = useMemo<OrgMetric[]>(() => {
    const count = (predicate: (role: RoleRecord) => boolean) =>
      String(roles.filter(predicate).length);
    return [
      {
        id: "total",
        label: "Total Defined Roles",
        value: String(roles.length),
        icon: "badge",
      },
      {
        id: "approved",
        label: "Approved Skills Profiles",
        value: count((r) => r.status === "approved" || r.status === "published"),
        icon: "check",
        tone: "success",
      },
      {
        id: "awaiting",
        label: "Awaiting Review",
        value: count((r) => r.status === "awaiting_review"),
        icon: "clock",
        tone: "warning",
      },
      {
        id: "unprofiled",
        label: "Not Yet Profiled",
        value: count((r) => r.status === "draft"),
        icon: "draft",
      },
    ];
  }, [roles]);

  const list = useListQuery({
    data: roles,
    searchKeys: ["title", "departmentName"],
    initialSort: { id: "title", direction: "asc" },
    initialFilters: initialStatus ? { status: initialStatus } : undefined,
    filterFn: (row, filters) => {
      if (filters.department && filters.department !== "all") {
        if (row.departmentId !== filters.department) return false;
      }
      if (filters.status && filters.status !== "all") {
        // Supports comma-separated values, e.g. "approved,published".
        if (!filters.status.split(",").includes(row.status)) return false;
      }
      return true;
    },
    getSortValue: (row, id) => {
      if (id === "employeeCount") return row.employeeCount;
      if (id === "updatedAt") return row.updatedAt;
      if (id === "title") return row.title;
      if (id === "departmentName") return row.departmentName;
      return null;
    },
  });

  const save = useCallback(
    async (request: ReturnType<typeof updateBcmsJobRole> | ReturnType<typeof deleteBcmsJobRole>, done: string) => {
      const result = await request;
      if (result.ok) {
        toast.success(done);
        router.refresh();
      } else toast.error(result.message);
      return result.ok;
    },
    [router],
  );

  const askToDeactivate = useCallback(
    (role: RoleRecord) => {
      if (!live) {
        setDeactivateTarget(role);
        return;
      }
      setConfirmation({
        title: "Deactivate role?",
        description: `“${role.title}” will be hidden from the directory. Show inactive roles to reactivate it.`,
        action: "Deactivate",
        run: () => save(updateBcmsJobRole(role.id, { isActive: false }), `Deactivated “${role.title}”`),
      });
    },
    [live, save],
  );

  const columns = useMemo<DataTableColumn<RoleRecord>[]>(
    () => [
      {
        id: "title",
        header: "Role Title",
        sortable: true,
        cell: (row) => (
          <Link
            href={`/roles/${row.id}`}
            className="font-bold text-navy hover:text-green-deep"
            onClick={(e) => e.stopPropagation()}
          >
            {row.title}
            {row.isActive === false ? <span className="ml-2 text-xs font-normal text-slate-400">(inactive)</span> : null}
          </Link>
        ),
      },
      {
        id: "departmentName",
        header: "Department",
        sortable: true,
        accessorKey: "departmentName",
      },
      {
        id: "employeeCount",
        header: "Employee Count",
        sortable: true,
        cell: (row) =>
          isOrgAdmin ? (
            <button
              type="button"
              className="font-bold text-navy underline decoration-dotted underline-offset-4 hover:text-green-deep"
              aria-label={`${row.employeeCount} employees in ${row.title}. Show who is counted`}
              onClick={(e) => {
                e.stopPropagation();
                setEmployeesRole(row);
              }}
            >
              {row.employeeCount}
            </button>
          ) : (
            <span className="font-medium">{row.employeeCount}</span>
          ),
      },
      {
        id: "status",
        header: "Skills Profile Status",
        cell: (row) => <RoleStatusBadge status={row.status} withMeaning />,
      },
      ...(isOrgAdmin
        ? [
            {
              id: "coverage",
              header: "Skill Profile Coverage",
              cell: (row: RoleRecord) => {
                const coverage = live
                  ? row.coverage?.total
                    ? { approved: row.coverage.approved, required: row.coverage.total }
                    : null
                  : skillCoverage[row.id];
                if (!coverage) return <span className="text-xs text-slate-400">Not started</span>;
                const percent = coverage.required ? Math.round((coverage.approved / coverage.required) * 100) : 0;
                return (
                  <div
                    className="min-w-24"
                    title={`${coverage.approved} of ${coverage.required} required skills approved`}
                  >
                    <span className="text-sm font-bold text-navy">
                      {coverage.approved}/{coverage.required}
                    </span>
                    <div className="mt-1 h-1.5 rounded-full bg-slate-100" aria-hidden>
                      <div
                        className={cn("h-full rounded-full", percent === 100 ? "bg-green-lime" : "bg-amber-400")}
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </div>
                );
              },
            } satisfies DataTableColumn<RoleRecord>,
          ]
        : []),
      {
        id: "updatedAt",
        header: "Last Updated",
        sortable: true,
        cell: (row) => (
          <span className="text-xs text-slate-400">
            {row.updatedAt
              ? new Date(row.updatedAt).toLocaleDateString("en-GB", {
                  day: "2-digit",
                  month: "short",
                  year: "numeric",
                })
              : "—"}
          </span>
        ),
      },
      {
        id: "actions",
        header: "Actions",
        headerClassName: "text-right",
        className: "text-right",
        cell: (row) => (
          <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Edit ${row.title}`}
              onClick={() => (live ? setEditing(row) : router.push(`/roles/${row.id}/profile/setup`))}
            >
              <PenLineIcon className="size-4" />
            </Button>
            {row.isActive === false ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Reactivate ${row.title}`}
                onClick={() => void save(updateBcmsJobRole(row.id, { isActive: true }), `Reactivated “${row.title}”`)}
              >
                <RotateCcwIcon className="size-4" />
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="hover:bg-red-50 hover:text-red-500"
                aria-label={`Deactivate ${row.title}`}
                onClick={() => askToDeactivate(row)}
              >
                <BanIcon className="size-4" />
              </Button>
            )}
            {live ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="hover:bg-red-50 hover:text-red-500"
                aria-label={`Delete ${row.title}`}
                onClick={() =>
                  setConfirmation({
                    title: "Delete role?",
                    description: `“${row.title}” will be permanently deleted from BCMS. To keep it, deactivate it instead.`,
                    action: "Delete",
                    run: () => save(deleteBcmsJobRole(row.id), `Deleted “${row.title}”`),
                  })
                }
              >
                <Trash2Icon className="size-4" />
              </Button>
            ) : null}
          </div>
        ),
      },
    ],
    [router, isOrgAdmin, live, save, askToDeactivate],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Roles Directory"
        description="Define and manage organisational roles, their responsibilities and the skills and competencies required for effective performance."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={() => setBulkOpen(true)}>
              <UploadIcon className="size-4" aria-hidden />
              Bulk Upload
            </Button>
            <Button type="button" onClick={() => setCreateOpen(true)}>
              <PlusIcon className="size-4" aria-hidden />
              Create New Role
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {summaryMetrics.map((metric) => {
          const filterValue = METRIC_STATUS_FILTER[metric.id] ?? "all";
          const current = list.filters.status ?? "all";
          return (
            <OrgMetricCard
              key={metric.id}
              metric={metric}
              active={current === filterValue}
              onClick={() =>
                list.setFilter(
                  "status",
                  // Clicking an active status card clears the filter.
                  current === filterValue ? "all" : filterValue,
                )
              }
            />
          );
        })}
      </div>

      <FilterBar
        search={
          <SearchField
            placeholder="Search roles…"
            value={list.search}
            onChange={(e) => list.setSearch(e.target.value)}
          />
        }
        filters={
          <>
            <select
              className="h-10 min-w-40 rounded-lg border border-border-slate bg-slate-50 px-4 text-sm outline-none focus-visible:ring-2 focus-visible:ring-navy"
              value={list.filters.department ?? "all"}
              onChange={(e) => list.setFilter("department", e.target.value)}
            >
              <option value="all">All Departments</option>
              {(liveDepartments ?? SAMPLE_DEPARTMENTS).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <select
              className="h-10 min-w-40 rounded-lg border border-border-slate bg-slate-50 px-4 text-sm outline-none focus-visible:ring-2 focus-visible:ring-navy"
              value={list.filters.status ?? "all"}
              onChange={(e) => list.setFilter("status", e.target.value)}
            >
              <option value="all">All Statuses</option>
              <option value="draft">Draft</option>
              <option value="awaiting_review">Awaiting Review</option>
              <option value="approved,published">Approved &amp; Published</option>
              <option value="approved">Approved</option>
              <option value="changes_requested">Changes Requested</option>
              <option value="published">Published</option>
            </select>
            {live ? (
              <label className="flex items-center gap-2 text-sm text-slate-600">
                <input type="checkbox" className="size-4" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
                Show inactive
              </label>
            ) : null}
            <ProfileStatusLegend />
          </>
        }
        actions={
          <div className="flex items-center gap-2">
            <span className="mr-1 text-xs font-bold tracking-widest text-slate-400 uppercase">
              Display
            </span>
            <Button
              type="button"
              size="icon-sm"
              variant={view === "table" ? "secondary" : "ghost"}
              aria-label="Table view"
              onClick={() => setView("table")}
            >
              <ListIcon className="size-4" />
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant={view === "grid" ? "secondary" : "ghost"}
              aria-label="Grid view"
              onClick={() => setView("grid")}
            >
              <LayoutGridIcon className="size-4" />
            </Button>
          </div>
        }
      />

      {view === "table" ? (
        <DataTable
          columns={columns}
          data={list.items}
          sort={list.sort}
          onSortChange={list.toggleSort}
          onRowClick={(row) => router.push(`/roles/${row.id}`)}
          pageIndex={list.pageIndex}
          pageCount={list.pageCount}
          onPreviousPage={() => list.setPageIndex(list.pageIndex - 1)}
          onNextPage={() => list.setPageIndex(list.pageIndex + 1)}
          totalLabel={`${list.total} roles · page ${list.pageIndex + 1} of ${list.pageCount}`}
          emptyMessage="No roles match your filters."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.items.map((role) => (
            <Link
              key={role.id}
              href={`/roles/${role.id}`}
              className="rounded-xl border border-border-slate bg-white p-5 shadow-sm transition-all hover:border-green-lime hover:shadow-md"
            >
              <div className="mb-3 flex items-start justify-between gap-2">
                <h3 className="font-bold text-navy">{role.title}</h3>
                <RoleStatusBadge status={role.status} withMeaning />
              </div>
              <p className="text-sm text-slate-500">{role.departmentName}</p>
              <p className="mt-4 text-xs font-bold text-slate-400 uppercase">
                {role.employeeCount} employees
              </p>
            </Link>
          ))}
          {list.items.length === 0 ? (
            <p className="col-span-full py-12 text-center text-sm text-slate-500">
              No roles match your filters.
            </p>
          ) : null}
        </div>
      )}

      <RoleEmployeesDialog
        role={employeesRole}
        live={live}
        onOpenChange={(open) => {
          if (!open) setEmployeesRole(null);
        }}
      />

      <RoleBulkUploadDialog
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        live={liveDepartments ? { roles: initialRoles, departments: liveDepartments } : undefined}
        onCreated={(created) => (live ? router.refresh() : setRoles((prev) => [...created, ...prev]))}
      />

      <CreateRoleDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        liveDepartments={liveDepartments}
        onSaved={(id) => {
          if (id) router.push(`/roles/${id}`);
          else router.refresh();
        }}
        onCreated={(role) => {
          setRoles((prev) => [role, ...prev]);
          router.push(`/roles/${role.id}/profile/setup`);
        }}
      />

      {editing ? (
        <CreateRoleDialog
          key={editing.id}
          open
          onOpenChange={(open) => {
            if (!open) setEditing(null);
          }}
          liveDepartments={liveDepartments}
          role={editing}
          onSaved={() => router.refresh()}
        />
      ) : null}

      <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />

      <Dialog
        open={Boolean(deactivateTarget)}
        onOpenChange={(open) => {
          if (!open) setDeactivateTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Deactivate role?</DialogTitle>
            <DialogDescription>
              {deactivateTarget
                ? `“${deactivateTarget.title}” will be removed from the directory (mock).`
                : null}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="-mx-6 -mb-6">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setDeactivateTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={async () => {
                if (!deactivateTarget) return;
                await deactivateRole(deactivateTarget.id);
                setRoles((prev) =>
                  prev.filter((r) => r.id !== deactivateTarget.id),
                );
                toast.success(`Deactivated “${deactivateTarget.title}”`);
                setDeactivateTarget(null);
              }}
            >
              Deactivate
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Organisation pages are for the HR Admin, not the HRBP. */}
      {user?.portal === "hr_ld_admin" ? null : (
        <p className="text-xs text-slate-400">
          Need org structure first?{" "}
          <Link
            href="/org/departments"
            className={cn(buttonVariants({ variant: "link" }), "h-auto p-0")}
          >
            Setting up your organisation? Start by defining the roles.
          </Link>
        </p>
      )}
    </div>
  );
}
