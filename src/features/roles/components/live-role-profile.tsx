"use client";

import Link from "next/link";
import { useState } from "react";
import { PlusIcon, SparklesIcon } from "lucide-react";
import { toast } from "sonner";

import { FormDialog, TextDialog } from "@/components/bcms/dialogs";
import { day, LevelSelect, Loaded, NativeSelect, Panel, ProfileBadge } from "@/components/bcms/parts";
import { Field } from "@/components/shared/field";
import { FileDropzone } from "@/components/shared/file-dropzone";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { bcmsSend } from "@/lib/bcms-client";
import { levelText } from "@/lib/bcms-client/levels";
import { useBcms, useBcmsAction, useCan } from "@/lib/bcms-client/hooks";
import type { JobRoleDetail, ProfileSkill, SkillCategory, SkillLevel } from "@/lib/bcms-client/types";

const CATEGORIES: [SkillCategory, string][] = [
  ["technical", "Technical"],
  ["behavioural", "Behavioural"],
  ["knowledge", "Knowledge"],
];
const EDITABLE = ["not_profiled", "draft", "changes_requested"];

/** A job role's skills profile in BCMS: written with AI or by hand, accepted skill by skill, then approved. */
export function LiveRoleProfile({ roleId }: { roleId: string }) {
  const resource = useBcms<{ jobRole: JobRoleDetail }>(`/job-roles/${roleId}`);
  return <Loaded resource={resource}>{({ jobRole }) => <Profile role={jobRole} onRole={(next) => resource.setData({ jobRole: next })} />}</Loaded>;
}

function Profile({ role, onRole }: { role: JobRoleDetail; onRole: (role: JobRoleDetail) => void }) {
  const canManage = useCan("structure.manage");
  const canApprove = useCan("profiles.approve");
  const { busy, run } = useBcmsAction();
  const [dialog, setDialog] = useState<"add" | "changes" | "reopen" | ProfileSkill | null>(null);
  const editable = EDITABLE.includes(role.status) && canManage;
  const path = `/job-roles/${role.id}`;

  async function change(method: "POST" | "PUT" | "PATCH" | "DELETE", sub: string, body?: unknown, success?: string) {
    const reply = await run(() => bcmsSend<{ jobRole: JobRoleDetail }>(method, `${path}${sub}`, body), success);
    if (reply.ok) {
      onRole(reply.data.jobRole);
      setDialog(null);
    }
    return reply.ok;
  }

  const accepted = role.skills.filter((s) => s.isApproved).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Skills profile: ${role.title}`}
        description={role.department?.name}
        breadcrumbs={
          <Link href={`/roles/${role.id}`} className="text-sm text-slate-500 hover:underline">
            Back to {role.title}
          </Link>
        }
        actions={
          <>
            <ProfileBadge status={role.status} />
            {editable && role.skills.length > 0 ? (
              <Button type="button" disabled={busy} onClick={() => void change("POST", "/profile/submit", undefined, "Submitted for review")}>
                Submit for review
              </Button>
            ) : null}
            {role.status === "awaiting_review" && canApprove ? (
              <>
                <Button type="button" variant="secondary" disabled={busy} onClick={() => setDialog("changes")}>
                  Request changes
                </Button>
                <Button type="button" disabled={busy} onClick={() => void change("POST", "/profile/approve", undefined, "Profile approved and published")}>
                  Approve and publish
                </Button>
              </>
            ) : null}
            {!EDITABLE.includes(role.status) && canManage ? (
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setDialog("reopen")}>
                Reopen to edit
              </Button>
            ) : null}
          </>
        }
      />

      {role.status === "changes_requested" && role.reviewNote ? (
        <p role="note" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          <strong>Changes requested:</strong> {role.reviewNote}
        </p>
      ) : null}
      {role.status === "awaiting_review" && !canApprove ? (
        <p className="rounded-xl border border-border-slate bg-white p-4 text-sm text-slate-600">Submitted on {day(role.submittedAt)}. Someone who can approve profiles will review it.</p>
      ) : null}

      {editable ? <Inputs key={role.id} role={role} onRole={onRole} /> : null}

      <Panel
        title={`Skills (${role.skills.length})`}
        description={role.skills.length ? `${accepted} of ${role.skills.length} accepted. Every skill must be accepted, with a level, before review.` : "Generate a profile above, or add skills by hand."}
        actions={
          editable ? (
            <>
              {accepted < role.skills.length ? (
                <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void change("PUT", "/skills/approval", { isApproved: true }, "All skills accepted")}>
                  Accept all
                </Button>
              ) : null}
              <Button type="button" size="sm" onClick={() => setDialog("add")}>
                <PlusIcon aria-hidden /> Add skill
              </Button>
            </>
          ) : null
        }
      >
        <div className="space-y-6">
          {CATEGORIES.map(([category, label]) => {
            const skills = role.skills.filter((s) => s.category === category);
            if (!skills.length) return null;
            return (
              <div key={category}>
                <h3 className="text-eyebrow mb-2">{label}</h3>
                <ul className="divide-y divide-border-slate">
                  {skills.map((skill) => (
                    <li key={skill.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="text-sm font-bold text-navy">
                          {skill.name} {skill.isApproved ? <Badge variant="success">Accepted</Badge> : <Badge variant="warning">To review</Badge>}
                        </p>
                        <p className="text-xs text-slate-500">
                          Required: {levelText(skill.requiredLevel)}
                          {skill.weight !== null ? ` · importance ${Math.round(skill.weight * 100)}%` : ""}
                        </p>
                        {skill.description ? <p className="mt-1 text-xs text-slate-500">{skill.description}</p> : null}
                      </div>
                      {editable ? (
                        <div className="flex shrink-0 gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={busy}
                            aria-label={`${skill.isApproved ? "Undo acceptance of" : "Accept"} ${skill.name}`}
                            onClick={() => void change("PUT", "/skills/approval", { skillIds: [skill.id], isApproved: !skill.isApproved })}
                          >
                            {skill.isApproved ? "Undo" : "Accept"}
                          </Button>
                          <Button type="button" size="sm" variant="secondary" disabled={busy} aria-label={`Edit ${skill.name}`} onClick={() => setDialog(skill)}>
                            Edit
                          </Button>
                          <Button type="button" size="sm" variant="destructive" disabled={busy} aria-label={`Remove ${skill.name}`} onClick={() => void change("DELETE", `/skills/${skill.id}`, undefined, `${skill.name} removed`)}>
                            Remove
                          </Button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </Panel>

      {dialog === "changes" ? (
        <TextDialog
          title="Request changes"
          description="The profile goes back to its author with your note."
          label="What should change?"
          submitLabel="Send back"
          minLength={10}
          busy={busy}
          onClose={() => setDialog(null)}
          onSubmit={(note) => void change("POST", "/profile/request-changes", { note }, "Sent back for changes")}
        />
      ) : null}
      {dialog === "reopen" ? (
        <FormDialog
          title="Reopen this profile?"
          description="It becomes a draft again and must be approved again. People in this role cannot join a new assessment cycle until then."
          submitLabel="Reopen"
          busy={busy}
          onClose={() => setDialog(null)}
          onSubmit={() => void change("POST", "/profile/reopen", undefined, "Profile reopened")}
        />
      ) : null}
      {dialog === "add" || (dialog && typeof dialog === "object") ? (
        <SkillDialog
          skill={typeof dialog === "object" ? dialog : undefined}
          busy={busy}
          onClose={() => setDialog(null)}
          onSubmit={(input) => (typeof dialog === "object" ? void change("PATCH", `/skills/${dialog.id}`, input, "Skill saved") : void change("POST", "/skills", input, "Skill added"))}
        />
      ) : null}
    </div>
  );
}

/** What the profile is written from: the job description, the role's purpose and the knowledge sources. */
function Inputs({ role, onRole }: { role: JobRoleDetail; onRole: (role: JobRoleDetail) => void }) {
  const save = useBcmsAction();
  const generate = useBcmsAction();
  const read = useBcmsAction();
  const [confirming, setConfirming] = useState(false);
  const [form, setForm] = useState({
    overview: role.overview ?? "",
    jobDescription: role.jobDescription ?? "",
    useInternalFramework: role.useInternalFramework,
    useIndustryStandards: role.useIndustryStandards,
  });
  const busy = save.busy || generate.busy || read.busy;
  // The title is enough: BCMS asks the AI for the objective and job description when they are empty.
  const ready = form.useInternalFramework || form.useIndustryStandards;

  async function write() {
    setConfirming(false);
    // Whether the AI wrote into a box that was empty.
    const wrote = (r: JobRoleDetail) => (!form.overview.trim() && !!r.overview?.trim()) || (!form.jobDescription.trim() && !!r.jobDescription?.trim());
    const reply = await generate.run(
      () => bcmsSend<{ jobRole: JobRoleDetail }>("POST", `/job-roles/${role.id}/profile/generate`, form),
      ({ jobRole }) => (wrote(jobRole) ? "Profile written. Review what the AI wrote above, and each skill." : "Profile written. Review each skill."),
    );
    if (!reply.ok) return;
    const { jobRole } = reply.data;
    // Shows what the AI wrote into an empty box; BCMS never replaces what was written.
    setForm((f) => ({ ...f, overview: jobRole.overview ?? f.overview, jobDescription: jobRole.jobDescription ?? f.jobDescription }));
    onRole(jobRole);
  }
  return (
    <Panel
      title="What the role involves"
      description="AI suggests the skills and levels from this, and writes the objective and job description if they are empty. You review every one."
      actions={
        <>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() =>
              void save.run(() => bcmsSend<{ jobRole: JobRoleDetail }>("PATCH", `/job-roles/${role.id}`, form), "Saved").then((reply) => {
                if (reply.ok) onRole(reply.data.jobRole);
              })
            }
          >
            Save
          </Button>
          <Button type="button" size="sm" variant="accent" disabled={busy || !ready} onClick={() => (role.skills.length ? setConfirming(true) : void write())}>
            <SparklesIcon aria-hidden /> {generate.busy ? "Writing the profile…" : role.skills.length ? "Generate again" : "Generate with AI"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {generate.busy ? (
          <p role="status" className="text-sm text-slate-500">
            This can take a minute or two. Keep this page open.
          </p>
        ) : null}
        <Field label="Role objective" htmlFor="profile-overview">
          <Textarea id="profile-overview" rows={3} maxLength={4000} value={form.overview} onChange={(e) => setForm((f) => ({ ...f, overview: e.target.value }))} />
        </Field>
        <Field label="Job description" htmlFor="profile-description">
          <Textarea id="profile-description" rows={8} value={form.jobDescription} onChange={(e) => setForm((f) => ({ ...f, jobDescription: e.target.value }))} />
        </Field>
        <FileDropzone
          className="p-6"
          accept=".pdf,.docx,.txt"
          maxBytes={10 * 1024 * 1024}
          title="Or read the job description from a file"
          hint="PDF, Word (.docx) or text, up to 10 MB. It replaces the text above."
          loading={read.busy}
          disabled={busy}
          onInvalid={(message) => toast.error(message)}
          onFile={async (file) => {
            const body = new FormData();
            body.append("file", file);
            const reply = await read.run(() => bcmsSend<{ text: string }>("POST", "/job-roles/extract-text", body), `Read ${file.name}`);
            if (reply.ok) setForm((f) => ({ ...f, jobDescription: reply.data.text }));
          }}
        />
        <fieldset className="space-y-2 text-sm">
          <legend className="text-eyebrow mb-2">Knowledge sources</legend>
          <label className="flex items-center gap-3">
            <input type="checkbox" className="size-4 accent-navy" checked={form.useInternalFramework} onChange={(e) => setForm((f) => ({ ...f, useInternalFramework: e.target.checked }))} />
            Your organisation&apos;s skills framework
          </label>
          <label className="flex items-center gap-3">
            <input type="checkbox" className="size-4 accent-navy" checked={form.useIndustryStandards} onChange={(e) => setForm((f) => ({ ...f, useIndustryStandards: e.target.checked }))} />
            Industry standards
          </label>
          {!ready ? <p className="text-xs text-slate-500">To generate, choose at least one source.</p> : null}
        </fieldset>
      </div>
      {confirming ? (
        <FormDialog
          title="Generate again?"
          description={`The ${role.skills.length} skills below are replaced, including any you added or changed.`}
          submitLabel="Replace them"
          onClose={() => setConfirming(false)}
          onSubmit={() => void write()}
        />
      ) : null}
    </Panel>
  );
}

type SkillInput = { name: string; category: SkillCategory; description: string | null; requiredLevel: number; weight: number | null };

function SkillDialog({ skill, busy, onClose, onSubmit }: { skill?: ProfileSkill; busy: boolean; onClose: () => void; onSubmit: (input: SkillInput) => void }) {
  const levels = useBcms<{ levels: SkillLevel[] }>("/job-roles/levels");
  const [name, setName] = useState(skill?.name ?? "");
  const [category, setCategory] = useState<SkillCategory>(skill?.category ?? "technical");
  const [description, setDescription] = useState(skill?.description ?? "");
  const [level, setLevel] = useState<number | null>(skill?.requiredLevel ?? null);
  const [importance, setImportance] = useState(skill?.weight === null || skill?.weight === undefined ? "" : String(Math.round(skill.weight * 100)));
  const [tried, setTried] = useState(false);
  const weight = importance === "" ? null : Number(importance) / 100;
  const badWeight = weight !== null && !(weight >= 0 && weight <= 1);
  return (
    <FormDialog
      title={skill ? `Edit ${skill.name}` : "Add skill"}
      submitLabel={skill ? "Save" : "Add skill"}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (name.trim().length < 2 || level === null || badWeight) return;
        onSubmit({ name: name.trim(), category, description: description.trim() || null, requiredLevel: level, weight });
      }}
    >
      <Field label="Skill" htmlFor="skill-name" error={tried && name.trim().length < 2 ? "Enter the skill" : undefined}>
        <Input id="skill-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Category" htmlFor="skill-category">
          <NativeSelect id="skill-category" value={category} onChange={(e) => setCategory(e.target.value as SkillCategory)}>
            {CATEGORIES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Importance (%)" htmlFor="skill-weight" hint="Optional. 70 or more makes it essential." error={badWeight ? "Use 0 to 100" : undefined}>
          <Input id="skill-weight" type="number" min={0} max={100} value={importance} onChange={(e) => setImportance(e.target.value)} />
        </Field>
      </div>
      <Field
        label="Required level"
        htmlFor="skill-level"
        hint={levels.data?.levels.find((l) => l.level === level)?.description}
        error={tried && level === null ? "Choose the level the role needs" : undefined}
      >
        <LevelSelect id="skill-level" value={level} onChange={setLevel} />
      </Field>
      <Field label="Description" htmlFor="skill-description">
        <Textarea id="skill-description" value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
