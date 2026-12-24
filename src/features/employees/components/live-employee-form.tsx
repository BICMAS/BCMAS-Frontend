"use client";

import { useMemo, useState } from "react";

import { FormDialog } from "@/components/bcms/dialogs";
import { NativeSelect } from "@/components/bcms/parts";
import { Field } from "@/components/shared/field";
import { Input } from "@/components/ui/input";
import type { BcmsReply } from "@/lib/bcms-client";
import { query } from "@/lib/bcms-client";
import { useBcms, useBcmsAction, useDebounced } from "@/lib/bcms-client/hooks";
import type { Employee, EmployeeInput, EmployeeList, JobRoleSummary, Named } from "@/lib/bcms-client/types";

import { indentedDepartments } from "@/features/organisation/services/department-tree";

import type { Outcome } from "../services/bcms-employees";

/** BCMS's departments in tree order, each `label` indented under its parent, for dropdowns. */
export function useDepartments() {
  const list = useBcms<{ departments: (Named & { parent?: { id: string } | null })[] }>("/org/departments").data?.departments;
  return useMemo(() => indentedDepartments(list ?? []), [list]);
}
export const useJobRoles = () => useBcms<{ jobRoles: JobRoleSummary[] }>("/job-roles").data?.jobRoles ?? [];

/** Finds a current employee by name, email or employee ID. */
export function EmployeePicker({ id, value, onChange, exclude, label }: { id: string; value: { id: string; name: string } | null; onChange: (value: { id: string; name: string } | null) => void; exclude?: string; label: string }) {
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const found = useBcms<EmployeeList>(term.length >= 2 ? `/employees${query({ search: term, pageSize: 20 })}` : null);
  const options = (found.data?.employees ?? []).filter((e) => e.id !== exclude);
  return (
    <div className="space-y-2">
      <Input id={id} value={search} placeholder="Type a name, email or employee ID" onChange={(e) => setSearch(e.target.value)} />
      <NativeSelect
        aria-label={label}
        value={value?.id ?? ""}
        onChange={(e) => {
          const chosen = options.find((o) => o.id === e.target.value);
          onChange(chosen ? { id: chosen.id, name: chosen.fullName } : e.target.value && value ? value : null);
        }}
      >
        <option value="">Nobody</option>
        {value && !options.some((o) => o.id === value.id) ? <option value={value.id}>{value.name}</option> : null}
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.fullName} ({o.employeeCode})
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Adds or edits an employee. `initial` fills in a new employee's name and email (e.g. someone just invited). */
export function EmployeeFormDialog({
  employee,
  initial,
  onClose,
  onSubmit,
  onDone,
}: {
  employee?: Employee;
  initial?: { fullName: string; email: string };
  onClose: () => void;
  onSubmit: (input: EmployeeInput) => Promise<BcmsReply<Outcome>>;
  onDone: (outcome: Outcome) => void;
}) {
  const departments = useDepartments();
  const jobRoles = useJobRoles();
  const { busy, run } = useBcmsAction();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState({
    employeeCode: employee?.employeeCode ?? "",
    fullName: employee?.fullName ?? initial?.fullName ?? "",
    email: employee?.email ?? initial?.email ?? "",
    departmentId: employee?.department?.id ?? "",
    jobRoleId: employee?.jobRole?.id ?? "",
    location: employee?.location ?? "",
    startDate: employee?.startDate ?? "",
  });
  const [manager, setManager] = useState(employee?.manager ? { id: employee.manager.id, name: employee.manager.fullName } : null);
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));
  const roles = jobRoles.filter((r) => !form.departmentId || r.department?.id === form.departmentId || r.id === form.jobRoleId);

  async function submit() {
    const problems: Record<string, string> = {};
    if (!form.employeeCode.trim()) problems.employeeCode = "Employee ID is required";
    if (form.fullName.trim().length < 2) problems.fullName = "Enter the full name";
    if (!EMAIL.test(form.email.trim())) problems.email = "Enter a valid email address";
    setErrors(problems);
    if (Object.keys(problems).length) return;
    const input: EmployeeInput = {
      employeeCode: form.employeeCode.trim(),
      fullName: form.fullName.trim(),
      email: form.email.trim().toLowerCase(),
      departmentId: form.departmentId || null,
      jobRoleId: form.jobRoleId || null,
      managerId: manager?.id ?? null,
      location: form.location.trim() || null,
      startDate: form.startDate || null,
    };
    const reply = await run(() => onSubmit(input), (o) => (o.sentForApproval ? "Sent for approval" : employee ? "Employee saved" : "Employee added"));
    if (reply.ok) onDone(reply.data);
    else setErrors(Object.fromEntries(Object.entries(reply.fields).map(([path, message]) => [path.split(".").pop()!, message])));
  }

  return (
    <FormDialog
      wide
      title={employee ? `Edit ${employee.fullName}` : "Add employee"}
      description="A new job role starts as pending until the mapping is confirmed."
      submitLabel={employee ? "Save" : "Add employee"}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Employee ID" htmlFor="employee-code" error={errors.employeeCode}>
          <Input id="employee-code" value={form.employeeCode} maxLength={40} onChange={(e) => set("employeeCode")(e.target.value)} />
        </Field>
        <Field label="Full name" htmlFor="employee-name" error={errors.fullName}>
          <Input id="employee-name" value={form.fullName} maxLength={120} onChange={(e) => set("fullName")(e.target.value)} />
        </Field>
        <Field label="Work email" htmlFor="employee-email" error={errors.email}>
          <Input id="employee-email" type="email" value={form.email} maxLength={254} onChange={(e) => set("email")(e.target.value)} />
        </Field>
        <Field label="Start date" htmlFor="employee-start" error={errors.startDate}>
          <Input id="employee-start" type="date" value={form.startDate} onChange={(e) => set("startDate")(e.target.value)} />
        </Field>
        <Field label="Department" htmlFor="employee-department" error={errors.departmentId}>
          <NativeSelect
            id="employee-department"
            value={form.departmentId}
            onChange={(e) => setForm((f) => ({ ...f, departmentId: e.target.value, jobRoleId: "" }))}
          >
            <option value="">Not set</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Job role" htmlFor="employee-role" error={errors.jobRoleId}>
          <NativeSelect
            id="employee-role"
            value={form.jobRoleId}
            onChange={(e) => {
              const role = jobRoles.find((r) => r.id === e.target.value);
              setForm((f) => ({ ...f, jobRoleId: e.target.value, departmentId: role?.department?.id ?? f.departmentId }));
            }}
          >
            <option value="">Not mapped</option>
            {employee?.jobRole && !roles.some((r) => r.id === employee.jobRole!.id) && form.jobRoleId === employee.jobRole.id ? (
              <option value={employee.jobRole.id}>{employee.jobRole.title}</option>
            ) : null}
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Line manager" htmlFor="employee-manager" error={errors.managerId}>
          <EmployeePicker id="employee-manager" label="Line manager" value={manager} onChange={setManager} exclude={employee?.id} />
        </Field>
        <Field label="Location" htmlFor="employee-location" error={errors.location}>
          <Input id="employee-location" value={form.location} maxLength={120} onChange={(e) => set("location")(e.target.value)} />
        </Field>
      </div>
    </FormDialog>
  );
}
