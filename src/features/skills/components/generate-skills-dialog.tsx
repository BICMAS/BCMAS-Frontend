"use client";

import { useState } from "react";
import { SparklesIcon } from "lucide-react";
import { toast } from "sonner";

import { Field } from "@/components/shared/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { describeAiError } from "@/features/ai/api/errors";
import type { BcmsSkill } from "@/features/skills/services/live-skills";
import {
  addDraftSkills,
  type LibraryRole,
  type SuggestedSkill,
  suggestionRequest,
  suggestLibrarySkills,
} from "@/features/skills/services/library-ai";
import { SKILL_CATEGORY_LABELS, type SkillCategory } from "@/lib/mock/types";

const CATEGORIES: SkillCategory[] = ["technical", "behavioural", "knowledge"];
const COUNTS = [5, 10, 15, 20];

type Props = {
  /** Names of the skills already in the library, so the AI does not suggest them again. */
  existing: string[];
  /** The organisation's job roles, which the suggestions are based on. */
  roles: LibraryRole[];
  /** Called with the skills saved as drafts. */
  onAdded: (skills: BcmsSkill[]) => void;
};

/** "Generate with AI": the AI suggests skills the library lacks; HR ticks the ones to add as drafts. */
export function GenerateSkillsButton({ existing, roles, onAdded }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
        <SparklesIcon className="size-4" aria-hidden />
        Generate with AI
      </Button>
      {open ? <GenerateSkillsDialog existing={existing} roles={roles} onAdded={onAdded} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function GenerateSkillsDialog({ existing, roles, onAdded, onClose }: Props & { onClose: () => void }) {
  const [focus, setFocus] = useState("");
  const [categories, setCategories] = useState<SkillCategory[]>(CATEGORIES);
  const [count, setCount] = useState(10);
  const [busy, setBusy] = useState<"generating" | "saving" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<SuggestedSkill[] | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [kept, setKept] = useState<Set<number>>(new Set());

  const canGenerate = categories.length > 0 && (focus.trim().length > 0 || roles.length > 0);

  async function generate() {
    setBusy("generating");
    setError(null);
    try {
      const reply = await suggestLibrarySkills(suggestionRequest({ focus, categories, count }, existing, roles));
      setSuggestions(reply.skills);
      setWarnings(reply.warnings);
      setKept(new Set(reply.skills.map((_, i) => i)));
    } catch (err) {
      const { title, message } = describeAiError(err);
      setError(`${title}. ${message}`);
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!suggestions) return;
    setBusy("saving");
    const chosen = suggestions.filter((_, i) => kept.has(i));
    const result = await addDraftSkills(chosen);
    setBusy(null);
    if (result.added.length) {
      onAdded(result.added);
      toast.success(`Added ${result.added.length} skill${result.added.length === 1 ? "" : "s"} as drafts`, {
        description: "Review each one, then publish it to make it part of the approved framework.",
      });
    }
    if (result.existing.length) toast.message(`Already in the library: ${result.existing.join(", ")}`);
    if (result.failed.length) {
      // Keep only the ones that failed, so they can be tried again.
      const failedNames = new Set(result.failed.map((f) => f.name));
      setSuggestions(chosen.filter((s) => failedNames.has(s.name)));
      setKept(new Set(result.failed.map((_, i) => i)));
      setError(`Could not add ${result.failed.map((f) => `${f.name} (${f.message})`).join("; ")}`);
      return;
    }
    onClose();
  }

  const toggle = (i: number) =>
    setKept((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Generate skills with AI</DialogTitle>
          <DialogDescription>
            {suggestions
              ? "Untick any you don't want. The rest are added as drafts for you to review and publish."
              : `Suggestions are based on your ${roles.length} job role${roles.length === 1 ? "" : "s"} and leave out the ${existing.length} skill${existing.length === 1 ? "" : "s"} already in the library.`}
          </DialogDescription>
        </DialogHeader>

        {suggestions ? (
          <div className="space-y-3">
            {warnings.map((w) => (
              <p key={w} className="text-xs text-slate-500">
                {w}
              </p>
            ))}
            {suggestions.length === 0 ? <p className="text-sm text-slate-500">No new skills to suggest.</p> : null}
            <ul className="space-y-2">
              {suggestions.map((s, i) => (
                <li key={`${s.name}-${i}`}>
                  <label className="flex cursor-pointer gap-3 rounded-lg border border-border-slate p-3 hover:bg-slate-50">
                    <Checkbox className="mt-0.5" checked={kept.has(i)} onCheckedChange={() => toggle(i)} disabled={busy !== null} />
                    <span className="min-w-0 space-y-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-navy">{s.name}</span>
                        <Badge variant="secondary" className="rounded uppercase">
                          {SKILL_CATEGORY_LABELS[s.category]}
                        </Badge>
                      </span>
                      <span className="block text-xs text-slate-600">{s.description}</span>
                      <span className="block text-[11px] text-slate-400">{s.reason}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="space-y-4">
            <Field label="Focus (optional)" htmlFor="ai-skills-focus" hint="For example: customer service, finance team, data and analytics.">
              <Textarea id="ai-skills-focus" rows={2} maxLength={1000} value={focus} onChange={(e) => setFocus(e.target.value)} />
            </Field>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-navy">Categories</legend>
              <div className="flex flex-wrap gap-4">
                {CATEGORIES.map((c) => (
                  <label key={c} className="flex items-center gap-2 text-sm text-navy">
                    <Checkbox
                      checked={categories.includes(c)}
                      onCheckedChange={(checked) =>
                        setCategories((prev) => (checked === true ? [...prev, c] : prev.filter((x) => x !== c)))
                      }
                    />
                    {SKILL_CATEGORY_LABELS[c]}
                  </label>
                ))}
              </div>
            </fieldset>
            <Field label="How many" htmlFor="ai-skills-count">
              <select
                id="ai-skills-count"
                className="h-10 rounded-lg border border-border-slate bg-white px-4 text-sm text-navy outline-none"
                value={count}
                onChange={(e) => setCount(Number(e.target.value))}
              >
                {COUNTS.map((n) => (
                  <option key={n} value={n}>
                    {n} skills
                  </option>
                ))}
              </select>
            </Field>
            {roles.length === 0 ? (
              <p className="text-xs text-slate-500">You have no job roles yet, so describe a focus for the AI to work from.</p>
            ) : null}
          </div>
        )}

        {error ? (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="secondary" disabled={busy !== null} onClick={onClose}>
            Cancel
          </Button>
          {suggestions ? (
            <>
              <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => setSuggestions(null)}>
                Back
              </Button>
              <Button type="button" disabled={busy !== null || kept.size === 0} onClick={() => void save()}>
                {busy === "saving" ? "Adding…" : `Add ${kept.size} as draft${kept.size === 1 ? "" : "s"}`}
              </Button>
            </>
          ) : (
            <Button type="button" disabled={busy !== null || !canGenerate} onClick={() => void generate()}>
              <SparklesIcon className="size-4" aria-hidden />
              {busy === "generating" ? "Generating…" : "Generate"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
