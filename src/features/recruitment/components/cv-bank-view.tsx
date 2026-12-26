"use client";

import { ArchiveIcon, DownloadIcon, FileTextIcon, MailIcon, PencilIcon, PlusIcon, SearchIcon, SparklesIcon, Trash2Icon, UploadIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { DataTable, type DataTableColumn } from "@/components/shared/data-table";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AiDisclaimer, AiInlineError } from "@/features/ai/components/shared/ai-states";
import { useAiAction } from "@/features/ai/hooks/use-ai-query";

import { cvRequirements } from "../services/candidates";
import {
  addCvToBank,
  cvBankConsentText,
  cvBankCounts,
  cvBankEmails,
  cvBankLocations,
  emptyCvBankInput,
  fitSignal,
  invitationBlocker,
  inviteToApply,
  listCvBank,
  matchFor,
  purgeExpiredCvs,
  removeFromBank,
  saveFitCheck,
  vacanciesForFitCheck,
  validateCvBankInput,
  type CvBankInput,
} from "../services/cv-bank";
import { cvFileFor, extractCvText, rememberCvFile } from "../services/cv-text";
import { liveCvRequirements, liveCvText, liveRecruitment, loadLiveCvBankEmails } from "../services/live-recruitment";
import { CV_MAX_BYTES, isRecruitmentLive } from "../services/vacancies";
import type { CvBankEntry, Vacancy } from "../types";
import { HrbpGate, formatDate, formatDateTime, runAction, runCommand, useRecruitmentRevision } from "./recruitment-shared";

/** HRBP page: CVs people agreed to keep for other roles, searchable and checkable against open vacancies. */
export function CvBankView() {
  return <HrbpGate>{(ctx) => <CvBank organisationId={ctx.organisationId} actor={ctx.actor} />}</HrbpGate>;
}

function CvBank({ organisationId, actor }: { organisationId: string; actor: string }) {
  const revision = useRecruitmentRevision();
  const [query, setQuery] = useState("");
  const [location, setLocation] = useState("");
  const [vacancyId, setVacancyId] = useState("");
  const [adding, setAdding] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const analyse = useAiAction((client, request: Parameters<typeof client.analyzeCv>[0]) => client.analyzeCv(request));

  const live = isRecruitmentLive();

  // Entries past their consent period are deleted (a scheduled job in the backend).
  useEffect(() => {
    if (!live) purgeExpiredCvs();
  }, [live]);

  const { rows, counts, locations, vacancies } = useMemo(() => {
    void revision;
    return {
      rows: listCvBank(organisationId, { query, location }),
      counts: cvBankCounts(organisationId),
      locations: cvBankLocations(organisationId),
      vacancies: vacanciesForFitCheck(organisationId),
    };
  }, [organisationId, query, location, revision]);

  const vacancy = vacancies.find((v) => v.id === vacancyId) ?? null;
  // Live: BCMS keeps the CV file, and the role profile to compare it with is the vacancy's job role.
  const hasCv = (e: CvBankEntry) => (live ? !!e.cv.fileName : !!e.cvText);
  const vacancyRoleId = vacancy?.roleId ?? null;
  const [liveRequirements, setLiveRequirements] = useState<{ roleId: string; found: Awaited<ReturnType<typeof liveCvRequirements>> } | null>(null);
  useEffect(() => {
    if (!live || !vacancyRoleId) return;
    let current = true;
    liveCvRequirements({ roleId: vacancyRoleId, roleTitle: "" })
      .then((found) => current && setLiveRequirements({ roleId: vacancyRoleId, found }))
      .catch(() => current && setLiveRequirements({ roleId: vacancyRoleId, found: null }));
    return () => {
      current = false;
    };
  }, [live, vacancyRoleId]);
  const requirementsFor = (against: Vacancy) =>
    live ? (liveRequirements && liveRequirements.roleId === against.roleId ? liveRequirements.found : null) : cvRequirements(against);
  const unchecked = vacancy && (!live || requirementsFor(vacancy)) ? rows.filter((e) => hasCv(e) && !matchFor(e, vacancy.id)) : [];
  const viewed = viewing ? (rows.find((e) => e.id === viewing) ?? listCvBank(organisationId).find((e) => e.id === viewing) ?? null) : null;

  /** Checks one CV against the vacancy; false stops "Check fit for all". */
  async function checkFit(entry: CvBankEntry, against: Vacancy) {
    const requirements = requirementsFor(against);
    if (!hasCv(entry) || !requirements) return false;
    setChecking(entry.id);
    try {
      if (live) {
        let cvText: string | null;
        try {
          cvText = await liveCvText("cv-bank", entry.id, entry.cv.fileName);
        } catch (error) {
          toast.error(error instanceof Error ? error.message : "Could not read the CV.");
          return false;
        }
        if (!cvText) {
          // A scanned CV has no text to read; skip it and go on with the rest.
          toast.error(`No text could be read from ${entry.fullName}'s CV, so its fit cannot be checked.`);
          return true;
        }
        const result = await analyse.run({ role_title: requirements.roleTitle, requirements: requirements.requirements, cv_text: cvText });
        return (
          !!result &&
          (await runCommand(
            () => liveRecruitment.saveFitCheck(organisationId, entry.id, against.id, result, requirements.roleTitle),
            `Fit check saved for ${entry.fullName}.`,
          ))
        );
      }
      if (!entry.cvText) return false;
      const result = await analyse.run({ role_title: requirements.roleTitle, requirements: requirements.requirements, cv_text: entry.cvText });
      return !!result && runAction(() => saveFitCheck(organisationId, entry.id, against.id, result, actor), `Fit check saved for ${entry.fullName}.`);
    } finally {
      setChecking(null);
    }
  }

  async function checkAll() {
    if (!vacancy) return;
    for (const entry of unchecked) {
      if (!(await checkFit(entry, vacancy))) break;
    }
  }

  const columns: DataTableColumn<CvBankEntry>[] = [
    {
      id: "person",
      header: "Person",
      cell: (row) => (
        <div>
          <p className="font-bold text-navy">{row.fullName}</p>
          <p className="text-[10px] text-slate-400">{row.email}</p>
          {row.headline ? <p className="text-xs text-slate-600">{row.headline}</p> : null}
        </div>
      ),
    },
    { id: "location", header: "Location", cell: (row) => <span className="text-xs">{row.location ?? "—"}</span> },
    {
      id: "source",
      header: "Source",
      cell: (row) => <span className="text-xs">{row.source === "application" ? `Applied for ${row.fromVacancy ?? "a vacancy"}` : "Added by HR"}</span>,
    },
    ...(vacancy
      ? [
          {
            id: "fit",
            header: `Fit: ${vacancy.title}`,
            cell: (row: CvBankEntry) => {
              const match = matchFor(row, vacancy.id);
              if (match) {
                const signal = fitSignal(match.analysis.result);
                return <Badge variant={signal.tone}>{signal.label}</Badge>;
              }
              if (!hasCv(row)) return <Badge variant="secondary">CV text unavailable</Badge>;
              if (live && liveRequirements?.roleId === vacancy.roleId && !liveRequirements.found) {
                return <Badge variant="secondary">No role profile</Badge>;
              }
              return (
                <Button type="button" size="sm" variant="secondary" disabled={analyse.pending} onClick={() => void checkFit(row, vacancy)}>
                  <SparklesIcon aria-hidden />
                  {checking === row.id ? "Checking…" : "Check fit"}
                </Button>
              );
            },
          } satisfies DataTableColumn<CvBankEntry>,
        ]
      : []),
    { id: "expires", header: "Kept until", cell: (row) => <span className="text-xs">{formatDate(row.expiresAt)}</span> },
    {
      id: "actions",
      header: "",
      cell: (row) => {
        const blocker = vacancy ? invitationBlocker(row, vacancy) : null;
        return (
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setViewing(row.id)} aria-label={`View ${row.fullName}`}>
              <FileTextIcon aria-hidden />
              View
            </Button>
            {vacancy ? (
              <Button
                type="button"
                size="sm"
                variant="accent"
                disabled={!!blocker}
                title={blocker ?? undefined}
                aria-label={`Invite ${row.fullName} to apply`}
                onClick={() =>
                  live
                    ? void runCommand(() => liveRecruitment.inviteToApply(organisationId, row.id, vacancy.id), `Invitation to apply sent to ${row.email}.`)
                    : runAction(() => inviteToApply(organisationId, row.id, vacancy.id, actor), `Invitation to apply sent to ${row.email}.`)
                }
              >
                <MailIcon aria-hidden />
                {row.invitations.some((i) => i.vacancyId === vacancy.id) ? "Invited" : "Invite to apply"}
              </Button>
            ) : null}
          </div>
        );
      },
    },
  ];

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="CV Bank"
        description="CVs people agreed to keep for other roles. Search them when a new role opens, check fit against the role profile, and invite good matches to apply."
        actions={
          <Button type="button" onClick={() => setAdding(true)}>
            <PlusIcon aria-hidden />
            Add CV
          </Button>
        }
      />

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        {[
          ["CVs in the bank", counts.total],
          ["Added in the last 30 days", counts.addedLast30Days],
          ["Due for deletion in 30 days", counts.expiringIn30Days],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-border-slate bg-white p-5 shadow-sm">
            <p className="text-2xl font-bold text-navy">{value}</p>
            <p className="text-xs text-slate-500">{label}</p>
          </div>
        ))}
      </div>

      <div className="mb-4 flex flex-col gap-3 lg:flex-row">
        <div className="relative max-w-md flex-1">
          <SearchIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search skills, roles, names or CV text…"
            className="pl-9"
            aria-label="Search the CV bank"
          />
        </div>
        <select
          aria-label="Location"
          className="h-9 rounded-lg border border-border-slate bg-white px-3 text-xs font-bold text-navy"
          value={location}
          onChange={(e) => setLocation(e.target.value)}
        >
          <option value="">Location: All</option>
          {locations.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>
        <select
          aria-label="Compare with vacancy"
          className="h-9 rounded-lg border border-border-slate bg-white px-3 text-xs font-bold text-navy"
          value={vacancyId}
          onChange={(e) => setVacancyId(e.target.value)}
        >
          <option value="">Compare with vacancy: None</option>
          {vacancies.map((v) => (
            <option key={v.id} value={v.id}>
              {v.title} ({v.location})
            </option>
          ))}
        </select>
        {vacancy ? (
          <Button type="button" variant="secondary" disabled={!unchecked.length || analyse.pending} onClick={() => void checkAll()}>
            <SparklesIcon aria-hidden />
            {analyse.pending ? "Checking…" : `Check fit for all (${unchecked.length})`}
          </Button>
        ) : null}
      </div>

      {vacancy ? (
        <div className="mb-4 space-y-2">
          <AiDisclaimer>
            Fit checks compare each CV with the {vacancy.roleTitle ?? vacancy.title} role profile. They are screening signals for a person to review: they
            never reject anyone, and only people you invite are contacted. Invited people apply through the normal link and take the same steps as
            every other applicant.
          </AiDisclaimer>
          <AiInlineError error={analyse.error} />
        </div>
      ) : null}

      <DataTable
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        emptyMessage={query || location ? "No CVs match your search." : "No CVs in the bank yet."}
      />
      <p className="mt-3 text-xs text-slate-500">
        Only CVs whose owners agreed are kept, for 12 months, and then deleted. Each person can remove their CV with the link in their email.
        The CV bank is visible only to your organisation&apos;s recruitment team.
      </p>

      <AddCvDialog open={adding} organisationId={organisationId} actor={actor} onClose={() => setAdding(false)} />
      <EntryDialog entry={viewed} organisationId={organisationId} onClose={() => setViewing(null)} />
    </div>
  );
}

function EntryDialog({ entry, organisationId, onClose }: { entry: CvBankEntry | null; organisationId: string; onClose: () => void }) {
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [editing, setEditing] = useState(false);
  const entryId = entry?.id ?? null;
  const liveDialog = isRecruitmentLive();
  useEffect(() => {
    if (liveDialog && entryId) void loadLiveCvBankEmails(organisationId, entryId);
  }, [liveDialog, organisationId, entryId]);
  const close = () => {
    setConfirmRemove(false);
    setEditing(false);
    onClose();
  };
  if (!entry) return null;
  const live = isRecruitmentLive();
  const original = cvFileFor(entry.id);
  const emails = cvBankEmails(organisationId, entry.id);

  async function download() {
    if (!entry) return;
    if (live) {
      try {
        await liveRecruitment.downloadBankCv(entry);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not download the CV.");
      }
      return;
    }
    const blob = original ?? (entry.cvText ? new Blob([entry.cvText], { type: "text/plain" }) : null);
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = original ? entry.cv.fileName : `${entry.fullName.replace(/\s+/g, "_")}-cv-text.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{entry.fullName}</DialogTitle>
          <DialogDescription>
            {entry.email}
            {entry.phone ? ` · ${entry.phone}` : ""}
            {entry.location ? ` · ${entry.location}` : ""} · kept until {formatDate(entry.expiresAt)}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[65vh] space-y-5 overflow-auto pr-1">
          {live && editing ? <EditCvDetails entry={entry} organisationId={organisationId} onDone={() => setEditing(false)} /> : null}
          <section>
            <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase">Consent</h3>
            <p className="mt-1 text-sm text-navy">{entry.consentText}</p>
            <p className="mt-1 text-xs text-slate-500">
              {entry.consentRecordedBy === "Candidate"
                ? `Given by ${entry.fullName} while applying for ${entry.fromVacancy ?? "a vacancy"}, ${formatDateTime(entry.consentAt)}.`
                : `Recorded by ${entry.consentRecordedBy}, ${formatDateTime(entry.consentAt)}: ${entry.consentNote}`}
            </p>
          </section>

          {entry.matches.length ? (
            <section>
              <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase">Fit checks</h3>
              <ul className="mt-2 space-y-2">
                {entry.matches.map((m) => {
                  const signal = fitSignal(m.analysis.result);
                  return (
                    <li key={m.vacancyId} className="rounded-lg border border-border-slate p-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-navy">{m.vacancyTitle}</span>
                        <Badge variant={signal.tone}>{signal.label}</Badge>
                        <span className="text-xs text-slate-400">
                          {m.analysis.analysedBy}, {formatDateTime(m.analysis.analysedAt)}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600">{m.analysis.result.summary}</p>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          <section>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase">CV · {entry.cv.fileName}</h3>
              <Button type="button" size="sm" variant="secondary" disabled={live ? !entry.cv.fileName : !original && !entry.cvText} onClick={download}>
                <DownloadIcon aria-hidden />
                Download CV
              </Button>
            </div>
            {entry.cvText ? (
              <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-slate-50 p-4 text-xs whitespace-pre-wrap text-navy">{entry.cvText}</pre>
            ) : (
              <p className="mt-2 text-sm text-slate-500">No text could be read from this CV. Download it to read it.</p>
            )}
          </section>

          <section>
            <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase">History</h3>
            <ul className="mt-2 space-y-1 text-xs text-slate-600">
              {[...entry.history].reverse().map((h, i) => (
                <li key={`${h.at}-${i}`}>
                  <span className="font-semibold text-navy">{h.action}</span> · {h.actor} · {formatDateTime(h.at)}
                  {h.note ? ` · ${h.note}` : ""}
                </li>
              ))}
            </ul>
          </section>

          {emails.length ? (
            <section>
              <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase">Emails</h3>
              <ul className="mt-2 space-y-2">
                {emails.map((m) => (
                  <li key={m.id} className="rounded-lg bg-slate-50 p-3 text-xs">
                    <p className="font-bold text-navy">{m.subject}</p>
                    <p className="text-slate-400">{formatDateTime(m.at)}</p>
                    {m.body ? <p className="mt-1 whitespace-pre-line text-slate-600">{m.body}</p> : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>

        <DialogFooter className="items-center">
          {confirmRemove ? (
            <>
              <p className="mr-auto text-xs text-slate-600">Delete this CV and its record now? This cannot be undone.</p>
              <Button type="button" variant="secondary" onClick={() => setConfirmRemove(false)}>
                Keep
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={async () => {
                  const done = live
                    ? await runCommand(() => liveRecruitment.removeCv(entry.id), `${entry.fullName}'s CV was deleted.`)
                    : runAction(() => removeFromBank(organisationId, entry.id), `${entry.fullName}'s CV was deleted.`);
                  if (done) close();
                }}
              >
                Delete CV
              </Button>
            </>
          ) : (
            <>
              {live && !editing ? (
                <Button type="button" variant="secondary" onClick={() => setEditing(true)}>
                  <PencilIcon aria-hidden />
                  Edit Details
                </Button>
              ) : null}
              <Button type="button" variant="ghost" onClick={() => setConfirmRemove(true)}>
                <Trash2Icon aria-hidden />
                Remove from CV bank
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type AddErrors = Partial<Record<keyof CvBankInput, string>>;

function AddCvDialog({ open, organisationId, actor, onClose }: { open: boolean; organisationId: string; actor: string; onClose: () => void }) {
  const [input, setInput] = useState<CvBankInput>(emptyCvBankInput);
  const [file, setFile] = useState<File | null>(null);
  const [reading, setReading] = useState(false);
  const [errors, setErrors] = useState<AddErrors>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const set = <K extends keyof CvBankInput>(key: K, value: CvBankInput[K]) => setInput((i) => ({ ...i, [key]: value }));

  const close = () => {
    setInput(emptyCvBankInput());
    setFile(null);
    setErrors({});
    onClose();
  };

  async function choose(chosen: File) {
    setFile(chosen);
    setInput((i) => ({ ...i, cv: { fileName: chosen.name, sizeBytes: chosen.size, mimeType: chosen.type }, cvText: null }));
    setReading(true);
    try {
      const text = await extractCvText(chosen);
      setInput((i) => ({ ...i, cvText: text }));
    } finally {
      setReading(false);
    }
  }

  async function save() {
    const found = validateCvBankInput(input);
    setErrors(found);
    if (Object.keys(found).length) return;
    if (isRecruitmentLive()) {
      const added = await runCommand(
        () => liveRecruitment.addCv(organisationId, input, file),
        `${input.fullName.trim()}'s CV was added. We emailed them a link to remove it.`,
      );
      if (added) close();
      return;
    }
    let id = "";
    if (runAction(() => (id = addCvToBank(organisationId, input, actor)), `${input.fullName.trim()}'s CV was added. We emailed them a link to remove it.`)) {
      if (file) rememberCvFile(id, file);
      close();
    }
  }

  const field = (key: "fullName" | "email" | "phone" | "location" | "headline", label: string, type = "text") => (
    <label className="block text-xs font-bold text-navy">
      {label}
      <Input className="mt-1 font-normal" type={type} value={input[key]} onChange={(e) => set(key, e.target.value)} />
      {errors[key] ? (
        <span role="alert" className="mt-1 block font-semibold text-error-soft-foreground">
          {errors[key]}
        </span>
      ) : null}
    </label>
  );

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && close()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add a CV to the bank</DialogTitle>
          <DialogDescription>For referrals, walk-ins and speculative CVs. Only add a CV when the person has agreed to the wording below.</DialogDescription>
        </DialogHeader>
        <form
          className="max-h-[65vh] space-y-3 overflow-auto pr-1"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {field("fullName", "Full name")}
            {field("email", "Email", "email")}
            {field("phone", "Phone (optional)", "tel")}
            {field("location", "Location (optional)")}
          </div>
          {field("headline", "Current or wanted role (optional)")}

          <div>
            <p className="text-xs font-bold text-navy">CV</p>
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              className="sr-only"
              aria-label="CV file"
              onChange={(e) => {
                const chosen = e.target.files?.[0];
                if (chosen) void choose(chosen);
                e.target.value = "";
              }}
            />
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <Button type="button" variant="secondary" onClick={() => fileRef.current?.click()}>
                <UploadIcon aria-hidden />
                {input.cv ? "Replace CV" : "Choose CV"}
              </Button>
              {input.cv ? <span className="text-sm text-navy">{input.cv.fileName}</span> : null}
            </div>
            <p className="mt-1 text-xs text-slate-400">PDF or DOCX, up to {CV_MAX_BYTES / (1024 * 1024)} MB.</p>
            {reading ? <p className="mt-1 text-xs text-slate-500">Reading the CV…</p> : null}
            {input.cv && !reading && input.cvText === null ? (
              <p className="mt-1 text-xs text-slate-500">No text could be read from this file, so it cannot be searched or fit-checked. You can still add it.</p>
            ) : null}
            {errors.cv ? (
              <p role="alert" className="mt-1 text-xs font-semibold text-error-soft-foreground">
                {errors.cv}
              </p>
            ) : null}
          </div>

          <div className="rounded-lg bg-slate-50 p-3">
            <p className="text-xs font-bold text-navy">The person&apos;s agreement</p>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">{cvBankConsentText(organisationId)}</p>
            <label className="mt-2 flex items-start gap-2 text-sm text-navy">
              <Checkbox
                checked={input.consentConfirmed}
                onCheckedChange={(v) => set("consentConfirmed", v === true)}
                aria-label="The person agreed to this"
              />
              The person agreed to this.
            </label>
            {errors.consentConfirmed ? (
              <p role="alert" className="mt-1 text-xs font-semibold text-error-soft-foreground">
                {errors.consentConfirmed}
              </p>
            ) : null}
            <label className="mt-3 block text-xs font-bold text-navy">
              How and when did they agree?
              <Textarea
                className="mt-1 font-normal"
                rows={2}
                placeholder="For example: agreed by email on 3 March after a careers fair."
                value={input.consentNote}
                onChange={(e) => set("consentNote", e.target.value)}
              />
            </label>
            {errors.consentNote ? (
              <p role="alert" className="mt-1 text-xs font-semibold text-error-soft-foreground">
                {errors.consentNote}
              </p>
            ) : null}
            <p className="mt-2 text-xs text-slate-500">We email them to say their CV was added, with a link to remove it.</p>
          </div>

          <DialogFooter>
            <Button type="button" variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={reading}>
              <ArchiveIcon aria-hidden />
              Add to CV bank
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Live only: the phone number, skills and notes BCMS lets HR change (`PATCH /cv-bank/:id`). */
function EditCvDetails({ entry, organisationId, onDone }: { entry: CvBankEntry; organisationId: string; onDone: () => void }) {
  const [phone, setPhone] = useState(entry.phone ?? "");
  const [skills, setSkills] = useState(entry.headline ?? "");
  const [notes, setNotes] = useState(entry.consentNote ?? "");
  const [busy, setBusy] = useState(false);
  const list = (text: string) => [...new Set(text.split(",").map((s) => s.trim()).filter(Boolean))];

  async function save() {
    const changes: { phone?: string | null; skills?: string[]; notes?: string } = {};
    if (phone.trim() !== (entry.phone ?? "")) changes.phone = phone.trim() || null;
    if (list(skills).join(",") !== list(entry.headline ?? "").join(",")) changes.skills = list(skills);
    if (notes.trim() !== (entry.consentNote ?? "")) changes.notes = notes.trim();
    if (!Object.keys(changes).length) return onDone();
    setBusy(true);
    const ok = await runCommand(() => liveRecruitment.updateCv(organisationId, entry.id, changes), "CV details saved.");
    setBusy(false);
    if (ok) onDone();
  }

  return (
    <section aria-label="Edit details" className="space-y-3 rounded-lg border border-border-slate p-4">
      <h3 className="text-xs font-bold tracking-wide text-slate-500 uppercase">Edit details</h3>
      <label className="block text-xs font-semibold text-slate-600" htmlFor="cv-phone">
        Phone
        <Input id="cv-phone" className="mt-1" value={phone} maxLength={40} onChange={(e) => setPhone(e.target.value)} />
      </label>
      <label className="block text-xs font-semibold text-slate-600" htmlFor="cv-skills">
        Skills (separated by commas)
        <Input id="cv-skills" className="mt-1" value={skills} onChange={(e) => setSkills(e.target.value)} />
      </label>
      <label className="block text-xs font-semibold text-slate-600" htmlFor="cv-notes">
        Notes
        <Textarea id="cv-notes" className="mt-1" rows={3} maxLength={5000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" size="sm" disabled={busy || list(skills).length > 30} onClick={() => void save()}>
          {busy ? "Saving…" : "Save Details"}
        </Button>
      </div>
    </section>
  );
}
