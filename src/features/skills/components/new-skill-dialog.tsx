"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Field } from "@/components/shared/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { type BcmsSkill, createSkill } from "@/features/skills/services/live-skills";
import { problemsOf } from "@/lib/bcms-client";
import { SKILL_CATEGORY_LABELS, type SkillCategory } from "@/lib/mock/types";

const CATEGORIES: SkillCategory[] = ["technical", "behavioural", "knowledge"];

/** New Skill in the live library: a name, category and description, saved to BCMS as a draft or published. */
export function NewSkillDialog({ onCreated, onClose }: { onCreated: (skill: BcmsSkill) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState<SkillCategory>("technical");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmed = name.trim();
  const valid = trimmed.length >= 2 && trimmed.length <= 120;

  async function save(publish: boolean) {
    setBusy(true);
    setError(null);
    const reply = await createSkill({ name: trimmed, category, description: description.trim() }, publish);
    setBusy(false);
    if (!reply.ok) {
      const problems = problemsOf(reply);
      setError([reply.message, ...problems].join(" "));
      return;
    }
    const saved = reply.data.skill;
    toast.success(saved.isActive ? `Published “${saved.name}”` : `Saved “${saved.name}” as a draft`);
    onCreated(saved);
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New skill</DialogTitle>
          <DialogDescription>
            Add a skill to the library. A draft can be reviewed and published later; a published skill can be used in role profiles straight away.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Field label="Name" htmlFor="new-skill-name" hint="2 to 120 characters.">
            <Input id="new-skill-name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </Field>
          <Field label="Category" htmlFor="new-skill-category">
            <select
              id="new-skill-category"
              className="h-10 w-full rounded-lg border border-border-slate bg-white px-4 text-sm text-navy outline-none"
              value={category}
              onChange={(e) => setCategory(e.target.value as SkillCategory)}
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {SKILL_CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Description (optional)" htmlFor="new-skill-description">
            <Textarea id="new-skill-description" rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          {error ? (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="secondary" disabled={busy || !valid} onClick={() => void save(false)}>
            Save as draft
          </Button>
          <Button type="button" disabled={busy || !valid} onClick={() => void save(true)}>
            {busy ? "Saving…" : "Publish"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
