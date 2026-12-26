"use client";

import { DownloadIcon, Loader2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createRolesFromImport, listRoleRecords, roleImportDepartments } from "@/features/roles/services/mock-roles";
import { ROLE_TEMPLATE_COLUMNS, roleTemplateSheets, validateRoleRows, type RoleImportContext, type RoleImportRow } from "@/features/roles/services/role-import";
import type { RoleRecord } from "@/features/roles/types";
import { type BcmsFrameworkLevel, type BcmsSkill, isShown, statusOf } from "@/features/skills/services/live-skills";
import { frameworkLevels, listSkills } from "@/features/skills/services/mock-skills";
import { bcmsGet, bcmsSend } from "@/lib/bcms-client";
import { downloadWorkbookSheets, readSpreadsheetRows } from "@/lib/spreadsheet";

const SHOWN_ERRORS = 8;

/** BCMS's roles, skills or levels could not be loaded to check the file against. */
class ContextError extends Error {}
const TEMPLATE_FILE = "bcms-roles-upload-template.xlsx";

/** BCMS's roles and departments, when the directory is BCMS's. */
type LiveDirectory = { roles: RoleRecord[]; departments: ReadonlyArray<{ id: string; name: string }> };

async function importContext(live?: LiveDirectory): Promise<RoleImportContext> {
  if (!live) {
    return { roles: listRoleRecords(), departments: roleImportDepartments(), skills: await listSkills(), levels: frameworkLevels() };
  }
  const [skills, framework] = await Promise.all([
    bcmsGet<{ skills: BcmsSkill[] }>("/skills?includeInactive=true"),
    bcmsGet<{ levels: BcmsFrameworkLevel[] }>("/skills/framework"),
  ]);
  if (!skills.ok) throw new Error(skills.message);
  if (!framework.ok) throw new Error(framework.message);
  return {
    roles: live.roles,
    departments: [...live.departments],
    // Only published skills can go into a role profile.
    skills: skills.data.skills
      .filter((s) => isShown(s) && statusOf(s) === "published")
      .map((s) => ({ id: s.id, name: s.name, category: s.category as "technical" | "behavioural" | "knowledge" })),
    levels: [...framework.data.levels].sort((a, b) => a.level - b.level).map((l) => ({ rank: l.level, label: l.label })),
  };
}

/** BCMS's bulk upload: all the rows in one go, created as drafts (with skills) or not profiled. */
async function createInBcms(rows: RoleImportRow[], levels: RoleImportContext["levels"]): Promise<number> {
  const rank = new Map(levels.map((l) => [l.label, l.rank]));
  const reply = await bcmsSend<{ created: number }>("POST", "/job-roles/bulk", {
    roles: rows.map((row) => ({
      title: row.title,
      departmentId: row.department.id,
      overview: row.overview,
      skills: [
        ...row.technicalSkills.map((s) => ({ name: s.name, category: "technical", requiredLevel: rank.get(s.levelLabel) ?? null })),
        ...row.behaviouralSkills.map((name) => ({ name, category: "behavioural" })),
      ],
    })),
  });
  if (!reply.ok) {
    const rowsWithProblems = (reply.details as { rows?: { row: number; problems: string[] }[] } | undefined)?.rows;
    // BCMS counts rows from 1; the file's first role row is line 2.
    throw new RefusedError(rowsWithProblems?.length ? rowsWithProblems.map((r) => `Row ${r.row + 1}: ${r.problems.join("; ")}.`) : [reply.message]);
  }
  return reply.data.created;
}

/** BCMS refused the upload: what to fix, a line per row. Nothing was created. */
class RefusedError extends Error {
  constructor(readonly lines: string[]) {
    super(lines[0]);
  }
}

/** Upload many roles from the template. Every row is checked first; nothing is created if any row fails. */
export function RoleBulkUploadDialog({
  open,
  onOpenChange,
  onCreated,
  live,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** With BCMS's created roles the list reloads, so this gets none. */
  onCreated: (roles: RoleRecord[]) => void;
  /** The directory is BCMS's: check against its roles, departments and skills, and create there. */
  live?: LiveDirectory;
}) {
  const [errors, setErrors] = useState<string[]>([]);
  const [ready, setReady] = useState<{ fileName: string; rows: RoleImportRow[]; levels: RoleImportContext["levels"] } | null>(null);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setErrors([]);
    setReady(null);
  };

  const downloadTemplate = async () => {
    try {
      await downloadWorkbookSheets(TEMPLATE_FILE, roleTemplateSheets(await importContext(live)));
    } catch {
      toast.error("Could not create the template. Please try again.");
    }
  };

  const onFile = async (file: File) => {
    reset();
    setBusy(true);
    try {
      const context = await importContext(live).catch((error: Error) => {
        throw new ContextError(error.message);
      });
      const result = validateRoleRows(await readSpreadsheetRows(file), context);
      if (result.errors.length) {
        const more = result.errors.length - SHOWN_ERRORS;
        setErrors(result.errors.slice(0, SHOWN_ERRORS).concat(more > 0 ? [`…and ${more} more.`] : []));
      } else {
        setReady({ fileName: file.name, rows: result.rows, levels: context.levels });
      }
    } catch (error) {
      setErrors([error instanceof ContextError ? error.message : "The file could not be read. Upload the template as .xlsx or .csv."]);
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      const roles = live ? [] : await createRolesFromImport(ready.rows);
      const count = live ? await createInBcms(ready.rows, ready.levels) : roles.length;
      toast.success(`Created ${count} role${count === 1 ? "" : "s"} as drafts`);
      onCreated(roles);
      reset();
      onOpenChange(false);
    } catch (error) {
      if (error instanceof RefusedError) {
        const more = error.lines.length - SHOWN_ERRORS;
        setErrors(error.lines.slice(0, SHOWN_ERRORS).concat(more > 0 ? [`…and ${more} more.`] : []));
        setReady(null);
      } else toast.error(live && error instanceof Error ? error.message : "The roles could not be created. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Bulk Upload Roles</DialogTitle>
          <DialogDescription>
            Add many roles at once. Every row is checked first, and nothing is created if a row has a problem. New
            roles start as drafts; set up and submit their skills profiles as usual.
          </DialogDescription>
        </DialogHeader>
        <ol className="space-y-4 text-sm text-navy">
          <li>
            <span className="font-bold">1. Download the template</span>
            <p className="text-xs text-slate-500">
              Columns: {ROLE_TEMPLATE_COLUMNS.map((c) => (c.required ? `${c.key} *` : c.key)).join(", ")}. The
              Reference sheet lists the departments, skills and levels you can use.
            </p>
            <Button type="button" variant="secondary" size="sm" className="mt-2" onClick={() => void downloadTemplate()}>
              <DownloadIcon className="size-4" aria-hidden />
              Download template (.xlsx)
            </Button>
          </li>
          <li>
            <label htmlFor="role-upload-file" className="font-bold">
              2. Upload the completed file
            </label>
            <p className="text-xs text-slate-500">Excel (.xlsx) or CSV, first sheet, up to 500 roles.</p>
            <input
              id="role-upload-file"
              type="file"
              accept=".xlsx,.csv"
              disabled={busy}
              className="mt-2 block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-navy file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-white"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void onFile(file);
              }}
            />
          </li>
        </ol>

        {errors.length ? (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
            <p className="font-bold">Fix these issues and upload again:</p>
            <ul className="mt-1 list-disc pl-4">
              {errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {ready ? (
          <section aria-label="Roles to create" className="space-y-2 rounded-lg border border-border-slate bg-slate-50 p-3">
            <p className="text-sm font-bold text-navy">
              {ready.rows.length} role{ready.rows.length === 1 ? "" : "s"} ready from {ready.fileName}
            </p>
            <ul className="max-h-48 space-y-1 overflow-y-auto text-xs text-slate-600">
              {ready.rows.map((row) => (
                <li key={row.line}>
                  <span className="font-bold text-navy">{row.title}</span> · {row.department.name}
                  {row.technicalSkills.length || row.behaviouralSkills.length
                    ? ` · ${row.technicalSkills.length + row.behaviouralSkills.length} skills`
                    : ""}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" disabled={!ready || busy} onClick={() => void create()}>
            {busy ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
            {ready ? `Create ${ready.rows.length} role${ready.rows.length === 1 ? "" : "s"}` : "Create roles"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
