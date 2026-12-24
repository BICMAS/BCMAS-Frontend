"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2Icon } from "lucide-react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";

import { NativeSelect } from "@/components/bcms/parts";
import { Field } from "@/components/shared/field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  createDepartmentSchema,
  type CreateDepartmentInput,
} from "@/features/organisation/schemas/department-schema";
import { createBcmsDepartment, updateBcmsDepartment } from "@/features/organisation/services/bcms-structure";
import { MAX_DEPARTMENT_LEVEL, subtreeIds, treeOrder } from "@/features/organisation/services/department-tree";
import { createDepartment } from "@/features/organisation/services/mock-organisation";
import type { Department } from "@/features/organisation/types";

type AddDepartmentDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Sample departments only. */
  onCreated: (department: Department) => void;
  /** Save to BCMS, and say which department was saved (null when BCMS does not). */
  live?: boolean;
  onSaved?: (id: string | null) => void;
  /** The BCMS department being edited; a new one is added without it. Give the dialog a `key` per department. */
  department?: Department | null;
  /** BCMS departments it can go under. */
  departments?: Department[];
  /** The parent chosen when the dialog opens, for a new sub-department. */
  parentId?: string | null;
};

export function AddDepartmentDialog({
  open,
  onOpenChange,
  onCreated,
  live = false,
  onSaved,
  department = null,
  departments = [],
  parentId = null,
}: AddDepartmentDialogProps) {
  const initialParent = (department ? department.parentId : parentId) ?? "";
  const form = useForm<CreateDepartmentInput>({
    resolver: zodResolver(createDepartmentSchema),
    defaultValues: { name: department?.name ?? "", shortName: department?.shortName ?? "", tagCore: department?.tag === "core", parentId: initialParent },
  });
  // Not under itself or its own sub-departments, nor where it would go past BCMS's 5 levels.
  const below = department ? subtreeIds(departments, department.id) : new Set<string>();
  const parents = treeOrder(departments).filter((d) => !below.has(d.id) && (d.level ?? 1) < MAX_DEPARTMENT_LEVEL);

  const submitting = form.formState.isSubmitting;

  const onSubmit = form.handleSubmit(async (values) => {
    if (live) {
      const shortName = values.shortName || null;
      const parent = values.parentId || null;
      const result = department
        ? await updateBcmsDepartment(department.id, {
            name: values.name,
            shortName,
            isCore: values.tagCore,
            // Only a change moves it, so an older BCMS without sub-departments is not sent the field.
            ...(parent !== (department.parentId ?? null) ? { parentId: parent } : {}),
          })
        : await createBcmsDepartment({ name: values.name, ...(shortName ? { shortName } : {}), isCore: values.tagCore, ...(parent ? { parentId: parent } : {}) });
      if (!result.ok) {
        if (result.fields.name) form.setError("name", { message: result.fields.name });
        if (result.fields.shortName) form.setError("shortName", { message: result.fields.shortName });
        if (result.fields.parentId) form.setError("parentId", { message: result.fields.parentId });
        toast.error(result.message);
        return;
      }
      toast.success(`Department “${values.name}” ${department ? "saved" : "created"}`);
      if (!department) form.reset({ name: "", shortName: "", tagCore: false, parentId: initialParent });
      onSaved?.(department?.id ?? result.body.department?.id ?? null);
      onOpenChange(false);
      return;
    }
    const created = await createDepartment({
      name: values.name,
      tag: values.tagCore ? "core" : null,
    });
    toast.success(`Department “${created.name}” created`);
    onCreated(created);
    form.reset({ name: "", shortName: "", tagCore: false, parentId: "" });
    onOpenChange(false);
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{department ? "Edit Department" : parentId ? "Add Sub-department" : "Add Department"}</DialogTitle>
          <DialogDescription>
            {department
              ? "Change the department's details."
              : parentId
                ? `Create a department under ${departments.find((d) => d.id === parentId)?.name ?? "this department"}. Roles can be assigned after creation.`
                : "Create a new department in the organisational hierarchy. Roles can be assigned after creation."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <Controller
            control={form.control}
            name="name"
            render={({ field, fieldState }) => (
              <Field
                label="Department Name"
                htmlFor={field.name}
                error={fieldState.error?.message}
              >
                <Input
                  {...field}
                  id={field.name}
                  placeholder="e.g. Customer Success"
                  aria-invalid={fieldState.invalid || undefined}
                />
              </Field>
            )}
          />

          {live && (department || departments.length) ? (
            <Controller
              control={form.control}
              name="parentId"
              render={({ field, fieldState }) => (
                <Field label="Parent Department (optional)" htmlFor={field.name} error={fieldState.error?.message}>
                  <NativeSelect {...field} id={field.name} aria-invalid={fieldState.invalid || undefined}>
                    <option value="">None (top level)</option>
                    {parents.map((d) => (
                      <option key={d.id} value={d.id}>
                        {"\u00a0\u00a0".repeat((d.level ?? 1) - 1)}
                        {d.name}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              )}
            />
          ) : null}

          {live ? (
            <Controller
              control={form.control}
              name="shortName"
              render={({ field, fieldState }) => (
                <Field label="Short Name (optional)" htmlFor={field.name} error={fieldState.error?.message}>
                  <Input {...field} id={field.name} placeholder="e.g. CS" aria-invalid={fieldState.invalid || undefined} />
                </Field>
              )}
            />
          ) : null}

          <Controller
            control={form.control}
            name="tagCore"
            render={({ field }) => (
              <div className="flex items-center gap-2">
                <Checkbox
                  id="tagCore"
                  checked={field.value}
                  onCheckedChange={(checked) =>
                    field.onChange(checked === true)
                  }
                />
                <Label
                  htmlFor="tagCore"
                  className="text-sm font-normal tracking-normal text-slate-600 normal-case"
                >
                  Mark as CORE department
                </Label>
              </div>
            )}
          />

          <DialogFooter className="-mx-6 -mb-6">
            <Button
              type="button"
              variant="secondary"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2Icon className="size-4 animate-spin" />
                  {department ? "Saving…" : "Creating…"}
                </>
              ) : (
                department ? "Save Changes" : "Create Department"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
