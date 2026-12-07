"use client";

import { XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { FileDropzone } from "@/components/shared/file-dropzone";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { MockUser } from "@/types/user";

import { addCapabilityEvidence } from "../services/capability";
import { isRecent } from "../services/scoring";
import { EVIDENCE_KIND_LABEL, type AssessmentItem, type EvidenceKind } from "../types";
import { formatDay, runCapability } from "../use-capability";

type SkillRef = { skillId: string; name: string };

export function EvidenceList({ item, skills = [] }: { item: AssessmentItem; skills?: SkillRef[] }) {
  if (!item.evidence.length) return <p className="text-xs text-slate-500">No evidence added.</p>;
  const nameOf = (id: string) => skills.find((s) => s.skillId === id)?.name;
  return (
    <ul className="space-y-2" aria-label={`Evidence for ${item.name}`}>
      {item.evidence.map((e) => {
        const also = (e.skillIds ?? []).filter((id) => id !== item.skillId).map(nameOf).filter(Boolean);
        return (
          <li key={e.id} className="rounded-lg bg-slate-50 p-3 text-sm">
            <p className="flex flex-wrap items-center gap-2 font-bold text-navy">
              {e.title}
              <Badge variant={e.kind === "certificate" ? "info" : "secondary"}>{EVIDENCE_KIND_LABEL[e.kind ?? "work"]}</Badge>
              {isRecent(e) ? null : <Badge variant="warning">Over 12 months old</Badge>}
            </p>
            <p className="text-xs text-slate-500">
              {e.fileNames.length ? `${e.fileNames.join(", ")} · ` : ""}work done {formatDay(e.workDate)} · submitted {formatDay(e.addedAt)}
              {also.length ? ` · also supports ${also.join(", ")}` : ""}
            </p>
            {e.notes ? <p className="mt-1 text-sm text-slate-600">{e.notes}</p> : null}
          </li>
        );
      })}
    </ul>
  );
}

export function EvidenceForm({
  user,
  assessmentId,
  item,
  others = [],
  onDone,
}: {
  user: MockUser;
  assessmentId: string;
  item: AssessmentItem;
  /** Other skills this evidence can also be linked to. */
  others?: SkillRef[];
  onDone: () => void;
}) {
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [workDate, setWorkDate] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const [kind, setKind] = useState<EvidenceKind>("work");
  const [alsoFor, setAlsoFor] = useState<string[]>([]);
  const explaining = kind === "explanation";
  const ready = !!title.trim() && !!workDate && (explaining ? notes.trim().length >= 20 : files.length > 0);
  return (
    <form
      className="space-y-3 rounded-xl border border-border-slate p-4"
      aria-label={`Add evidence for ${item.name}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (runCapability(() => addCapabilityEvidence(user, assessmentId, item.skillId, { title, notes, workDate, fileNames: files, kind, alsoFor }), "Evidence added"))
          onDone();
      }}
    >
      <p className="text-xs text-slate-500">
        Use your own recent work (last 12 months): work outputs, projects, reports, presentations or performance records. Several examples are stronger than
        one, especially for Level 4 and 5.
      </p>
      <label className="block text-xs font-bold text-navy">
        Type
        <select
          className="mt-1 block h-10 rounded-lg border border-border-slate bg-white px-3 text-sm font-normal text-navy"
          value={kind}
          onChange={(e) => setKind(e.target.value as EvidenceKind)}
        >
          {(Object.keys(EVIDENCE_KIND_LABEL) as EvidenceKind[]).map((k) => (
            <option key={k} value={k}>
              {EVIDENCE_KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </label>
      {kind === "certificate" ? (
        <p className="rounded-lg bg-info-soft px-3 py-2 text-xs text-info-soft-foreground">
          A certificate shows learning. On its own it does not show that you apply the skill at work, so add a work example too if you can.
        </p>
      ) : null}
      <label className="block text-xs font-bold text-navy">
        Title
        <Input className="mt-1 font-normal" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="block text-xs font-bold text-navy">
        When was the work done?
        <Input className="mt-1 font-normal" type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} />
      </label>
      {explaining ? null : (
        <>
          <FileDropzone
            multiple
            accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,.ppt,.pptx,.xls,.xlsx"
            maxBytes={10 * 1024 * 1024}
            title="Attach files"
            hint="PDF, image, Word, PowerPoint or Excel, up to 10MB each."
            onFile={(file) => setFiles((list) => (list.includes(file.name) ? list : [...list, file.name]))}
            onInvalid={(message) => toast.error(message)}
          />
          {files.length ? (
            <ul className="space-y-1" aria-label="Attached files">
              {files.map((name) => (
                <li key={name} className="flex items-center justify-between rounded-lg border border-border-slate px-3 py-1 text-sm text-navy">
                  {name}
                  <button type="button" aria-label={`Remove ${name}`} onClick={() => setFiles((list) => list.filter((f) => f !== name))}>
                    <XIcon className="size-4 text-slate-400" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
      <label className="block text-xs font-bold text-navy">
        {explaining ? "Describe the work, what you did and the result (at least 20 characters)" : "What does it show? (optional)"}
        <Textarea className="mt-1 font-normal" rows={explaining ? 4 : 2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      {others.length ? (
        <fieldset className="space-y-1">
          <legend className="text-xs font-bold text-navy">Also supports (optional)</legend>
          {others.map((o) => (
            <label key={o.skillId} className="flex items-center gap-2 text-sm text-navy">
              <input
                type="checkbox"
                checked={alsoFor.includes(o.skillId)}
                onChange={(e) => setAlsoFor((list) => (e.target.checked ? [...list, o.skillId] : list.filter((id) => id !== o.skillId)))}
              />
              {o.name}
            </label>
          ))}
        </fieldset>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!ready}>
          Add evidence
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function EvidenceSection({
  user,
  assessmentId,
  item,
  canAdd,
  skills = [],
}: {
  user: MockUser;
  assessmentId: string;
  item: AssessmentItem;
  canAdd: boolean;
  /** The assessment's skills, to link evidence to more than one. */
  skills?: SkillRef[];
}) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="space-y-2">
      <EvidenceList item={item} skills={skills} />
      {!canAdd ? null : adding ? (
        <EvidenceForm user={user} assessmentId={assessmentId} item={item} others={skills.filter((s) => s.skillId !== item.skillId)} onDone={() => setAdding(false)} />
      ) : (
        <Button type="button" size="sm" variant="secondary" onClick={() => setAdding(true)} aria-label={`Add evidence for ${item.name}`}>
          Add evidence
        </Button>
      )}
    </div>
  );
}
