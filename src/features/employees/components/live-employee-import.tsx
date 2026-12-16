"use client";

import Link from "next/link";
import { useState } from "react";
import { DownloadIcon } from "lucide-react";
import { toast } from "sonner";

import { Panel } from "@/components/bcms/parts";
import { FileDropzone } from "@/components/shared/file-dropzone";
import { PageHeader } from "@/components/shared/page-header";
import { Button, buttonVariants } from "@/components/ui/button";
import { useBcmsAction } from "@/lib/bcms-client/hooks";
import type { ImportError, ImportRow } from "@/lib/bcms-client/types";
import { readSpreadsheetRows } from "@/lib/spreadsheet";

import { checkImport, importEmployees, importRowsFrom, IMPORT_HEADERS, MAX_IMPORT_ROWS } from "../services/bcms-employees";

type Checked = { fileName: string; rows: ImportRow[]; errors: ImportError[] };

function downloadTemplate() {
  const csv = `${IMPORT_HEADERS.join(",")}\nEMP-1001,Ada Lovelace,ada@example.com,Information Technology,Software Engineer,EMP-1000,London,2026-01-31\n`;
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "bcms-employee-import-template.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Bulk import (POST /employees/import): the file is checked first, and nothing is added until it has no problems. */
export function LiveEmployeeImport() {
  const { busy, run } = useBcmsAction();
  const [checked, setChecked] = useState<Checked | null>(null);
  const [result, setResult] = useState<string | null>(null);

  async function read(file: File) {
    setResult(null);
    setChecked(null);
    let sheet: Record<string, string>[];
    try {
      sheet = await readSpreadsheetRows(file);
    } catch {
      toast.error("This file could not be read. Save it as .xlsx or .csv and try again.");
      return;
    }
    const { rows, missing } = importRowsFrom(sheet);
    if (!rows.length) return void toast.error("The file has no rows.");
    if (missing.length) return void toast.error(`Missing columns: ${missing.join(", ")}`);
    if (rows.length > MAX_IMPORT_ROWS) return void toast.error(`Import at most ${MAX_IMPORT_ROWS} rows at a time.`);
    const reply = await run(() => checkImport(rows));
    if (reply.ok) setChecked({ fileName: file.name, rows, errors: reply.data.errors });
  }

  async function confirm() {
    if (!checked) return;
    const count = checked.rows.length;
    const reply = await run(() => importEmployees(checked.rows));
    if (reply.ok) {
      setChecked(null);
      setResult(reply.data.sentForApproval ? `The import of ${count} employees was sent for approval.` : `${count} employees were imported.`);
    } else {
      const errors = (reply.details as { errors?: ImportError[] } | null)?.errors;
      if (errors?.length) setChecked({ ...checked, errors });
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bulk Employee Import"
        description="Add many employees at once. The file is checked before anything is added."
        actions={
          <Button type="button" variant="secondary" onClick={downloadTemplate}>
            <DownloadIcon aria-hidden /> Template
          </Button>
        }
      />
      {result ? (
        <p role="status" className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-800">
          {result}{" "}
          <Link href="/employees" className="font-bold underline">
            Open the directory
          </Link>
        </p>
      ) : null}
      <FileDropzone
        accept=".csv,.xlsx"
        maxBytes={5 * 1024 * 1024}
        hint={`.csv or .xlsx, up to ${MAX_IMPORT_ROWS} rows`}
        loading={busy}
        selectedName={checked?.fileName}
        onInvalid={(message) => toast.error(message)}
        onFile={read}
      />
      {checked ? (
        checked.errors.length ? (
          <Panel title={`${checked.errors.length} ${checked.errors.length === 1 ? "problem" : "problems"} to fix`} description="Nothing was imported. Correct the file and choose it again.">
            <ul className="max-h-96 divide-y divide-border-slate overflow-y-auto text-sm">
              {checked.errors.map((e, i) => (
                <li key={i} className="flex gap-4 py-2">
                  {/* Row 1 of the data is line 2 of the file, under the headings. */}
                  <span className="w-20 shrink-0 font-bold text-navy">Line {e.row + 1}</span>
                  <span className="text-slate-600">{e.message}</span>
                </li>
              ))}
            </ul>
          </Panel>
        ) : (
          <Panel
            title={`${checked.rows.length} ${checked.rows.length === 1 ? "employee" : "employees"} ready`}
            description="No problems found. People with a job role start as pending until the mapping is confirmed."
            actions={
              <Button type="button" disabled={busy} onClick={() => void confirm()}>
                {busy ? "Importing…" : "Import"}
              </Button>
            }
          >
            <p className="text-sm text-slate-500">
              {checked.rows.slice(0, 5).map((r) => r.fullName).join(", ")}
              {checked.rows.length > 5 ? ` and ${checked.rows.length - 5} more` : ""}
            </p>
          </Panel>
        )
      ) : (
        <Panel title="Prepare your file">
          <ul className="list-disc space-y-2 pl-5 text-sm text-slate-600">
            <li>employee_code, full_name and email are required, and must be unique.</li>
            <li>department and job_role must match names already in BCMS.</li>
            <li>manager is an employee ID or email: someone already in BCMS, or another row.</li>
            <li>start_date looks like 2026-01-31.</li>
          </ul>
          <Link href="/employees" className={buttonVariants({ variant: "link", className: "mt-3 px-0" })}>
            Back to the directory
          </Link>
        </Panel>
      )}
    </div>
  );
}
