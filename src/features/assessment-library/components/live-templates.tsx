"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from "lucide-react";

import { FormDialog } from "@/components/bcms/dialogs";
import { BcmsProblem, day, Loaded, NativeSelect, Panel } from "@/components/bcms/parts";
import { DataTable, type DataTableColumn } from "@/components/shared/data-table";
import { Field } from "@/components/shared/field";
import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { SearchField } from "@/components/shared/search-field";
import { StatCard } from "@/components/shared/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PlatformGate } from "@/features/platform/components/platform-gate";
import { bcmsSend, query } from "@/lib/bcms-client";
import { useBcms, useBcmsAction, useDebounced } from "@/lib/bcms-client/hooks";
import type { AssessmentTemplate, Option, TemplateOptions, TemplateQuestion } from "@/lib/bcms-client/types";

const STATUS = { DRAFT: ["Draft", "secondary"], PUBLISHED: ["Published", "success"], ARCHIVED: ["Archived", "warning"] } as const;
const StatusBadge = ({ status }: { status: AssessmentTemplate["status"] }) => <Badge variant={STATUS[status][1]}>{STATUS[status][0]}</Badge>;
const labelOf = (options: Option[] | undefined, value: string) => options?.find((o) => o.value === value)?.label ?? value;
const useOptions = () => useBcms<TemplateOptions>("/assessment-templates/options").data;

function Choices({ options }: { options: Option[] | undefined }) {
  return options?.map((o) => (
    <option key={o.value} value={o.value}>
      {o.label}
    </option>
  ));
}

/** The master assessment templates (GET /assessment-templates). Platform Super Admin only. */
export function LiveTemplateLibrary() {
  return (
    <PlatformGate>
      <Library />
    </PlatformGate>
  );
}

function Library() {
  const router = useRouter();
  const options = useOptions();
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({ status: "", assessmentType: "", roleFamily: "" });
  const [creating, setCreating] = useState(false);
  const term = useDebounced(search.trim());
  const list = useBcms<{ templates: AssessmentTemplate[]; summary: Record<"total" | "draft" | "published" | "archived", number> }>(`/assessment-templates${query({ search: term, ...filters })}`);
  const filter = (key: keyof typeof filters) => (e: React.ChangeEvent<HTMLSelectElement>) => setFilters((f) => ({ ...f, [key]: e.target.value }));
  const columns: DataTableColumn<AssessmentTemplate>[] = [
    {
      id: "name",
      header: "Template",
      cell: (t) => (
        <Link href={`/platform/assessment-library/${t.id}`} className="font-bold text-navy hover:underline" onClick={(e) => e.stopPropagation()}>
          {t.name}
        </Link>
      ),
    },
    { id: "type", header: "Type", cell: (t) => labelOf(options?.assessmentTypes, t.assessmentType) },
    { id: "family", header: "Role family", cell: (t) => labelOf(options?.roleFamilies, t.roleFamily) },
    { id: "questions", header: "Questions", cell: (t) => t.questionCount },
    { id: "minutes", header: "Minutes", cell: (t) => t.durationMinutes },
    { id: "status", header: "Status", cell: (t) => <StatusBadge status={t.status} /> },
  ];
  return (
    <div className="space-y-6">
      <PageHeader
        title="Central Assessment Library"
        description="Master templates every organisation can start from."
        actions={
          <Button type="button" onClick={() => setCreating(true)}>
            <PlusIcon aria-hidden /> New template
          </Button>
        }
      />
      {list.data ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="Templates" value={String(list.data.summary.total)} />
          <StatCard label="Published" value={String(list.data.summary.published)} />
          <StatCard label="Drafts" value={String(list.data.summary.draft)} />
          <StatCard label="Archived" value={String(list.data.summary.archived)} />
        </div>
      ) : null}
      <div className="flex flex-col gap-3 rounded-xl border border-border-slate bg-white p-4 lg:flex-row">
        <SearchField value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search templates…" aria-label="Search templates" />
        <NativeSelect aria-label="Status" className="lg:w-44" value={filters.status} onChange={filter("status")}>
          <option value="">Any status</option>
          <option value="DRAFT">Draft</option>
          <option value="PUBLISHED">Published</option>
          <option value="ARCHIVED">Archived</option>
        </NativeSelect>
        <NativeSelect aria-label="Type" className="lg:w-52" value={filters.assessmentType} onChange={filter("assessmentType")}>
          <option value="">Any type</option>
          <Choices options={options?.assessmentTypes} />
        </NativeSelect>
        <NativeSelect aria-label="Role family" className="lg:w-52" value={filters.roleFamily} onChange={filter("roleFamily")}>
          <option value="">Any role family</option>
          <Choices options={options?.roleFamilies} />
        </NativeSelect>
      </div>
      {list.error ? (
        <BcmsProblem error={list.error} onRetry={list.reload} />
      ) : list.data ? (
        <DataTable columns={columns} data={list.data.templates} emptyMessage="No templates match." onRowClick={(t) => router.push(`/platform/assessment-library/${t.id}`)} />
      ) : (
        <LoadingSkeleton variant="table" rows={5} />
      )}
      {creating ? <TemplateDialog options={options} onClose={() => setCreating(false)} onSaved={(t) => router.push(`/platform/assessment-library/${t.id}`)} /> : null}
    </div>
  );
}

function TemplateDialog({ template, options, onClose, onSaved }: { template?: AssessmentTemplate; options: TemplateOptions | null; onClose: () => void; onSaved: (t: AssessmentTemplate) => void }) {
  const { busy, run } = useBcmsAction();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState({
    name: template?.name ?? "",
    purpose: template?.purpose ?? "",
    assessmentType: template?.assessmentType ?? "",
    roleFamily: template?.roleFamily ?? "",
    targetProficiency: template?.targetProficiency ?? "",
    durationMinutes: String(template?.durationMinutes ?? 30),
    competencies: template?.competencies.join(", ") ?? "",
  });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  async function submit() {
    const minutes = Number(form.durationMinutes);
    const problems: Record<string, string> = {};
    if (form.name.trim().length < 3) problems.name = "Use at least 3 characters";
    if (!form.assessmentType) problems.assessmentType = "Choose a type";
    if (!form.roleFamily) problems.roleFamily = "Choose a role family";
    if (!form.targetProficiency) problems.targetProficiency = "Choose a level";
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 480) problems.durationMinutes = "5 to 480 minutes";
    setErrors(problems);
    if (Object.keys(problems).length) return;
    const body = { ...form, name: form.name.trim(), durationMinutes: minutes, competencies: form.competencies.split(",").map((c) => c.trim()).filter(Boolean) };
    const reply = await run(
      () => (template ? bcmsSend<{ template: AssessmentTemplate }>("PATCH", `/assessment-templates/${template.id}`, body) : bcmsSend<{ template: AssessmentTemplate }>("POST", "/assessment-templates", body)),
      template ? "Template saved" : "Draft created",
    );
    if (reply.ok) onSaved(reply.data.template);
    else setErrors(Object.fromEntries(Object.entries(reply.fields).map(([path, message]) => [path.split(".")[0]!, message])));
  }
  const pick = (key: "assessmentType" | "roleFamily" | "targetProficiency", label: string, list: Option[] | undefined) => (
    <Field label={label} htmlFor={`template-${key}`} error={errors[key]}>
      <NativeSelect id={`template-${key}`} value={form[key]} onChange={set(key)}>
        <option value="">Choose…</option>
        <Choices options={list} />
      </NativeSelect>
    </Field>
  );
  return (
    <FormDialog wide title={template ? "Edit template" : "New template"} submitLabel={template ? "Save" : "Create draft"} busy={busy} onClose={onClose} onSubmit={() => void submit()}>
      <Field label="Name" htmlFor="template-name" error={errors.name}>
        <Input id="template-name" value={form.name} maxLength={120} onChange={set("name")} />
      </Field>
      <Field label="Purpose" htmlFor="template-purpose" error={errors.purpose}>
        <Textarea id="template-purpose" value={form.purpose} maxLength={2000} onChange={set("purpose")} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        {pick("assessmentType", "Type", options?.assessmentTypes)}
        {pick("roleFamily", "Role family", options?.roleFamilies)}
        {pick("targetProficiency", "Target level", options?.proficiencyLevels)}
        <Field label="Minutes" htmlFor="template-minutes" error={errors.durationMinutes}>
          <Input id="template-minutes" type="number" min={5} max={480} value={form.durationMinutes} onChange={set("durationMinutes")} />
        </Field>
      </div>
      <Field label="Competencies" htmlFor="template-competencies" hint="Separate them with commas. Each question measures one." error={errors.competencies}>
        <Input id="template-competencies" value={form.competencies} onChange={set("competencies")} placeholder="Planning, Customer focus" />
      </Field>
    </FormDialog>
  );
}

/** One master template and its questions. */
export function LiveTemplate({ templateId }: { templateId: string }) {
  const resource = useBcms<{ template: AssessmentTemplate }>(`/assessment-templates/${templateId}`);
  return (
    <PlatformGate>
      <Loaded resource={resource}>{({ template }) => <TemplateDetail template={template} reload={resource.reload} onTemplate={(next) => resource.setData({ template: next })} />}</Loaded>
    </PlatformGate>
  );
}

function TemplateDetail({ template, reload, onTemplate }: { template: AssessmentTemplate; reload: () => void; onTemplate: (t: AssessmentTemplate) => void }) {
  const router = useRouter();
  const options = useOptions();
  const questions = useBcms<{ questions: TemplateQuestion[] }>(`/assessment-templates/${template.id}/questions`);
  const { busy, run } = useBcmsAction();
  const [dialog, setDialog] = useState<"edit" | "archive" | "delete" | "question" | { edit: TemplateQuestion } | { remove: TemplateQuestion } | null>(null);
  const path = `/assessment-templates/${template.id}`;
  const readOnly = template.status === "ARCHIVED";

  async function act(action: "publish" | "archive" | "restore", message: string) {
    const reply = await run(() => bcmsSend<{ template: AssessmentTemplate }>("POST", `${path}/${action}`), message);
    if (!reply.ok) return;
    setDialog(null);
    onTemplate(reply.data.template);
  }
  async function move(list: TemplateQuestion[], index: number, by: -1 | 1) {
    const ids = list.map((q) => q.id);
    [ids[index], ids[index + by]] = [ids[index + by]!, ids[index]!];
    await run(() => bcmsSend("PUT", `${path}/questions/order`, { questionIds: ids }));
    questions.reload();
  }
  const refresh = () => {
    setDialog(null);
    questions.reload();
    reload();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={template.name}
        description={template.purpose || undefined}
        breadcrumbs={
          <Link href="/platform/assessment-library" className="text-sm text-slate-500 hover:underline">
            Central Assessment Library
          </Link>
        }
        actions={
          <>
            <StatusBadge status={template.status} />
            {readOnly ? (
              <Button type="button" variant="secondary" disabled={busy} onClick={() => void act("restore", "Template restored")}>
                Restore
              </Button>
            ) : (
              <>
                <Button type="button" variant="secondary" onClick={() => setDialog("edit")}>
                  Edit
                </Button>
                {template.status === "DRAFT" ? (
                  <>
                    <Button type="button" variant="destructive" onClick={() => setDialog("delete")}>
                      Delete
                    </Button>
                    <Button type="button" disabled={busy} onClick={() => void act("publish", "Template published")}>
                      Publish
                    </Button>
                  </>
                ) : (
                  <Button type="button" variant="secondary" onClick={() => setDialog("archive")}>
                    Archive
                  </Button>
                )}
              </>
            )}
          </>
        }
      />
      <Panel title="Details">
        <dl className="grid grid-cols-2 gap-4 text-sm lg:grid-cols-5">
          {[
            ["Type", labelOf(options?.assessmentTypes, template.assessmentType)],
            ["Role family", labelOf(options?.roleFamilies, template.roleFamily)],
            ["Target level", labelOf(options?.proficiencyLevels, template.targetProficiency)],
            ["Minutes", String(template.durationMinutes)],
            ["Published", day(template.publishedAt)],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-slate-500">{label}</dt>
              <dd className="font-bold text-navy">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm text-slate-600">Competencies: {template.competencies.join(", ") || "none yet"}</p>
      </Panel>

      <Panel
        title="Questions"
        description={readOnly ? "Archived templates cannot be changed. Restore it first." : undefined}
        actions={
          readOnly ? null : (
            <Button type="button" size="sm" disabled={!template.competencies.length} title={template.competencies.length ? undefined : "Add a competency first"} onClick={() => setDialog("question")}>
              <PlusIcon aria-hidden /> Add question
            </Button>
          )
        }
      >
        <Loaded resource={questions}>
          {({ questions: list }) =>
            list.length === 0 ? (
              <p className="text-sm text-slate-500">{template.competencies.length ? "No questions yet." : "Add at least one competency (Edit), then add questions."}</p>
            ) : (
              <ol className="divide-y divide-border-slate">
                {list.map((q, i) => (
                  <li key={q.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="text-sm">
                      <p className="font-bold text-navy">
                        {q.code} · {q.title}
                      </p>
                      <p className="mt-1 text-slate-600">{q.text}</p>
                      <p className="mt-1 text-xs text-slate-500">
                        {labelOf(options?.responseTypes, q.responseType)} · {q.competency} · {labelOf(options?.difficultyLevels, q.difficulty)} · {q.options.length} options
                      </p>
                    </div>
                    {readOnly ? null : (
                      <div className="flex shrink-0 gap-2">
                        <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move ${q.code} up`} disabled={busy || i === 0} onClick={() => void move(list, i, -1)}>
                          <ArrowUpIcon aria-hidden />
                        </Button>
                        <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move ${q.code} down`} disabled={busy || i === list.length - 1} onClick={() => void move(list, i, 1)}>
                          <ArrowDownIcon aria-hidden />
                        </Button>
                        <Button type="button" size="sm" variant="secondary" aria-label={`Edit ${q.code}`} onClick={() => setDialog({ edit: q })}>
                          Edit
                        </Button>
                        <Button type="button" size="sm" variant="destructive" aria-label={`Delete ${q.code}`} onClick={() => setDialog({ remove: q })}>
                          Delete
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            )
          }
        </Loaded>
      </Panel>

      {dialog === "edit" ? (
        <TemplateDialog
          template={template}
          options={options}
          onClose={() => setDialog(null)}
          onSaved={(next) => {
            setDialog(null);
            onTemplate(next);
          }}
        />
      ) : null}
      {dialog === "archive" ? (
        <FormDialog title="Archive this template?" description="It can no longer be changed or used for new assessments. You can restore it." submitLabel="Archive" busy={busy} onClose={() => setDialog(null)} onSubmit={() => void act("archive", "Template archived")} />
      ) : null}
      {dialog === "delete" ? (
        <FormDialog
          title="Delete this draft?"
          description="The template and its questions cannot be brought back."
          submitLabel="Delete"
          destructive
          busy={busy}
          onClose={() => setDialog(null)}
          onSubmit={() =>
            void run(() => bcmsSend("DELETE", path), "Draft deleted").then((reply) => {
              if (reply.ok) router.push("/platform/assessment-library");
            })
          }
        />
      ) : null}
      {dialog === "question" || (dialog && typeof dialog === "object" && "edit" in dialog) ? (
        <QuestionDialog template={template} options={options} question={typeof dialog === "object" ? dialog.edit : undefined} onClose={() => setDialog(null)} onSaved={refresh} />
      ) : null}
      {dialog && typeof dialog === "object" && "remove" in dialog ? (
        <FormDialog
          title={`Delete ${dialog.remove.code}?`}
          description={dialog.remove.title}
          submitLabel="Delete question"
          destructive
          busy={busy}
          onClose={() => setDialog(null)}
          onSubmit={() =>
            void run(() => bcmsSend("DELETE", `${path}/questions/${dialog.remove.id}`), "Question deleted").then((reply) => {
              if (reply.ok) refresh();
            })
          }
        />
      ) : null}
    </div>
  );
}

const BLANK = [
  { text: "", isCorrect: false },
  { text: "", isCorrect: false },
];
const TRUE_FALSE = [
  { text: "True", isCorrect: false },
  { text: "False", isCorrect: false },
];

function QuestionDialog({ template, question, options, onClose, onSaved }: { template: AssessmentTemplate; question?: TemplateQuestion; options: TemplateOptions | null; onClose: () => void; onSaved: () => void }) {
  const { busy, run } = useBcmsAction();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState({
    title: question?.title ?? "",
    text: question?.text ?? "",
    responseType: question?.responseType ?? "MULTIPLE_CHOICE",
    competency: question?.competency ?? template.competencies[0] ?? "",
    difficulty: question?.difficulty ?? "INTERMEDIATE",
    rubric: question?.rubric ?? "",
  });
  const [answers, setAnswers] = useState(question?.options.map(({ text, isCorrect }) => ({ text, isCorrect })) ?? BLANK);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const fixed = form.responseType === "TRUE_FALSE";

  async function submit() {
    const list = answers.map((a) => ({ text: a.text.trim(), isCorrect: a.isCorrect }));
    const problems: Record<string, string> = {};
    if (form.title.trim().length < 3) problems.title = "Use at least 3 characters";
    if (form.text.trim().length < 10) problems.text = "Use at least 10 characters";
    if (list.some((a) => !a.text)) problems.options = "Fill in or remove empty options";
    else if (new Set(list.map((a) => a.text.toLowerCase())).size !== list.length) problems.options = "Two options are the same";
    else if (list.filter((a) => a.isCorrect).length !== 1) problems.options = "Mark the correct answer";
    setErrors(problems);
    if (Object.keys(problems).length) return;
    const body = { ...form, title: form.title.trim(), text: form.text.trim(), options: list };
    const path = `/assessment-templates/${template.id}/questions`;
    const reply = await run(() => (question ? bcmsSend("PATCH", `${path}/${question.id}`, body) : bcmsSend("POST", path, body)), question ? "Question saved" : "Question added");
    if (reply.ok) onSaved();
    else setErrors(Object.fromEntries(Object.entries(reply.fields).map(([key, message]) => [key.split(".")[0]!, message])));
  }

  return (
    <FormDialog wide title={question ? `Edit ${question.code}` : "Add question"} submitLabel={question ? "Save" : "Add question"} busy={busy} onClose={onClose} onSubmit={() => void submit()}>
      <Field label="Short title" htmlFor="question-title" error={errors.title}>
        <Input id="question-title" value={form.title} maxLength={120} onChange={set("title")} />
      </Field>
      <Field label="Question" htmlFor="question-text" error={errors.text}>
        <Textarea id="question-text" value={form.text} maxLength={4000} onChange={set("text")} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Answer type" htmlFor="question-type" error={errors.responseType}>
          <NativeSelect
            id="question-type"
            value={form.responseType}
            onChange={(e) => {
              set("responseType")(e);
              if (e.target.value === "TRUE_FALSE") setAnswers(TRUE_FALSE);
              else if (fixed) setAnswers(BLANK);
            }}
          >
            <Choices options={options?.responseTypes} />
          </NativeSelect>
        </Field>
        <Field label="Competency" htmlFor="question-competency" error={errors.competency}>
          <NativeSelect id="question-competency" value={form.competency} onChange={set("competency")}>
            {template.competencies.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Difficulty" htmlFor="question-difficulty" error={errors.difficulty}>
          <NativeSelect id="question-difficulty" value={form.difficulty} onChange={set("difficulty")}>
            <Choices options={options?.difficultyLevels} />
          </NativeSelect>
        </Field>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-eyebrow mb-2">Options (mark the correct one)</legend>
        {answers.map((answer, i) => (
          <div key={i} className="flex items-center gap-3">
            <input type="radio" name="correct" className="size-4 accent-navy" aria-label={`Option ${i + 1} is correct`} checked={answer.isCorrect} onChange={() => setAnswers((list) => list.map((a, j) => ({ ...a, isCorrect: i === j })))} />
            <Input aria-label={`Option ${i + 1}`} value={answer.text} maxLength={500} onChange={(e) => setAnswers((list) => list.map((a, j) => (i === j ? { ...a, text: e.target.value } : a)))} />
            {!fixed && answers.length > 2 ? (
              <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove option ${i + 1}`} onClick={() => setAnswers((list) => list.filter((_, j) => j !== i))}>
                <Trash2Icon aria-hidden />
              </Button>
            ) : null}
          </div>
        ))}
        {errors.options ? <p className="text-xs text-error">{errors.options}</p> : null}
        {!fixed && answers.length < 10 ? (
          <Button type="button" size="sm" variant="secondary" onClick={() => setAnswers((list) => [...list, { text: "", isCorrect: false }])}>
            <PlusIcon aria-hidden /> Add option
          </Button>
        ) : null}
      </fieldset>
      <Field label="Scoring notes" htmlFor="question-rubric" hint="Optional.">
        <Textarea id="question-rubric" value={form.rubric} maxLength={4000} onChange={set("rubric")} />
      </Field>
    </FormDialog>
  );
}
