"use client";

import Link from "next/link";
import { useState } from "react";

import { FormDialog } from "@/components/bcms/dialogs";
import { day, Loaded, MappingBadge, Panel } from "@/components/bcms/parts";
import { Field } from "@/components/shared/field";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useBcms, useBcmsAction, useCan } from "@/lib/bcms-client/hooks";
import type { Employee, EmployeeChange, EmployeeList } from "@/lib/bcms-client/types";

import { changeMapping, editEmployee, removeEmployee, type Outcome } from "../services/bcms-employees";
import { EmployeeFormDialog } from "./live-employee-form";

/** One employee in BCMS (GET /employees/{id}): their details, mapping, and changes waiting for approval. */
export function LiveEmployeeProfile({ employeeId }: { employeeId: string }) {
  const resource = useBcms<{ employee: Employee }>(`/employees/${employeeId}`);
  return <Loaded resource={resource}>{({ employee }) => <Profile employee={employee} reload={resource.reload} />}</Loaded>;
}

function Profile({ employee, reload }: { employee: Employee; reload: () => void }) {
  const canManage = useCan("employees.manage") && employee.status === "current";
  const pending = useBcms<{ changes: EmployeeChange[] }>(`/employee-changes?status=pending&employeeId=${employee.id}`);
  const reports = useBcms<EmployeeList>(employee.directReportCount > 0 ? `/employees?managerId=${employee.id}&pageSize=200` : null);
  const { busy, run } = useBcmsAction();
  const [dialog, setDialog] = useState<"edit" | "remove" | null>(null);

  const done = (outcome: Outcome) => {
    setDialog(null);
    reload();
    if (outcome.sentForApproval) pending.reload();
  };
  const setMapping = async (mappingStatus: string, message: string) => {
    const reply = await run(() => changeMapping(employee.id, { mappingStatus }), (o) => (o.sentForApproval ? "Sent for approval" : message));
    if (reply.ok) done(reply.data);
  };

  const facts: [string, React.ReactNode][] = [
    ["Employee ID", employee.employeeCode],
    ["Work email", employee.email],
    ["Department", employee.department?.name ?? "—"],
    [
      "Line manager",
      employee.manager ? (
        <Link key="manager" href={`/employees/${employee.manager.id}`} className="font-bold text-navy hover:underline">
          {employee.manager.fullName}
        </Link>
      ) : (
        "—"
      ),
    ],
    ["Location", employee.location ?? "—"],
    ["Start date", day(employee.startDate)],
    ["Sign-in account", employee.user ? (employee.user.isActive ? "Active" : "Deactivated") : "None linked"],
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={employee.fullName}
        description={employee.jobRole?.title ?? "Not mapped to a job role"}
        breadcrumbs={
          <Link href="/employees" className="text-sm text-slate-500 hover:underline">
            Employee Directory
          </Link>
        }
        actions={
          canManage ? (
            <>
              <Button type="button" variant="destructive" onClick={() => setDialog("remove")}>
                Remove
              </Button>
              <Button type="button" onClick={() => setDialog("edit")}>
                Edit
              </Button>
            </>
          ) : null
        }
      />
      {employee.status === "removed" ? (
        <p className="rounded-xl border border-border-slate bg-slate-50 p-4 text-sm text-slate-600">
          <Badge variant="secondary">Removed</Badge> Last working day {day(employee.lastWorkingDay)}. {employee.removalReason}
        </p>
      ) : null}
      {pending.data?.changes.map((change) => (
        <p key={change.id} className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          Waiting for approval: {change.summary}. Decide on it in the{" "}
          <Link href="/employees" className="font-bold underline">
            Employee Directory
          </Link>
          .
        </p>
      ))}

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Details">
          <dl className="grid grid-cols-2 gap-4 text-sm">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-slate-500">{label}</dt>
                <dd className="mt-0.5 break-words text-navy">{value}</dd>
              </div>
            ))}
          </dl>
        </Panel>
        <Panel title="Job role mapping">
          {employee.jobRole ? (
            <div className="space-y-4 text-sm">
              <p>
                <Link href={`/roles/${employee.jobRole.id}`} className="font-bold text-navy hover:underline">
                  {employee.jobRole.title}
                </Link>{" "}
                <MappingBadge status={employee.mappingStatus} />
              </p>
              <p className="text-slate-500">Only people whose mapping is confirmed can be included in an assessment cycle.</p>
              {canManage ? (
                <div className="flex flex-wrap gap-2">
                  {employee.mappingStatus !== "aligned" ? (
                    <Button type="button" size="sm" disabled={busy} onClick={() => void setMapping("aligned", "Mapping confirmed")}>
                      Confirm mapping
                    </Button>
                  ) : null}
                  {employee.mappingStatus !== "exception" ? (
                    <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void setMapping("exception", "Marked as an exception")}>
                      Mark as exception
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-slate-500">No job role yet.{canManage ? " Use Edit to choose one." : ""}</p>
          )}
        </Panel>
      </div>

      {employee.directReportCount > 0 ? (
        <Panel title={`Direct reports (${employee.directReportCount})`}>
          <ul className="divide-y divide-border-slate text-sm">
            {(reports.data?.employees ?? []).map((r) => (
              <li key={r.id} className="flex justify-between py-2">
                <Link href={`/employees/${r.id}`} className="font-bold text-navy hover:underline">
                  {r.fullName}
                </Link>
                <span className="text-slate-500">{r.jobRole?.title ?? "—"}</span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {dialog === "edit" ? <EmployeeFormDialog employee={employee} onClose={() => setDialog(null)} onSubmit={(input) => editEmployee(employee, input)} onDone={done} /> : null}
      {dialog === "remove" ? <RemoveDialog employee={employee} onClose={() => setDialog(null)} onDone={done} /> : null}
    </div>
  );
}

function RemoveDialog({ employee, onClose, onDone }: { employee: Employee; onClose: () => void; onDone: (outcome: Outcome) => void }) {
  const { busy, run } = useBcmsAction();
  const [reason, setReason] = useState("");
  const [lastWorkingDay, setLastWorkingDay] = useState("");
  const [tried, setTried] = useState(false);
  async function submit() {
    setTried(true);
    if (reason.trim().length < 3 || !lastWorkingDay) return;
    const reply = await run(() => removeEmployee(employee.id, { reason: reason.trim(), lastWorkingDay }), (o) => (o.sentForApproval ? "Sent for approval" : "Employee removed"));
    if (reply.ok) onDone(reply.data);
  }
  return (
    <FormDialog
      title={`Remove ${employee.fullName}?`}
      description={
        employee.directReportCount > 0
          ? `${employee.directReportCount} people report to them. Give those people another manager first.`
          : "They leave the directory, and their record is kept."
      }
      submitLabel="Remove"
      destructive
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      <Field label="Last working day" htmlFor="last-day" error={tried && !lastWorkingDay ? "Choose the last working day" : undefined}>
        <Input id="last-day" type="date" value={lastWorkingDay} onChange={(e) => setLastWorkingDay(e.target.value)} />
      </Field>
      <Field label="Reason" htmlFor="removal-reason" error={tried && reason.trim().length < 3 ? "Give a reason" : undefined}>
        <Textarea id="removal-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
