"use client";

import { SparklesIcon } from "lucide-react";
import { useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { levelLabel } from "../services/capability";
import { suggestDecision, type EvidenceSuggestion, type Judgement } from "../services/evidence-assist";
import { DECISION_LABEL, type AssessmentItem } from "../types";

/* ── Reviewer: AI evidence suggestion ─────────────────────────────────── */

const JUDGEMENT: Record<Judgement, { label: string; variant: "success" | "warning" | "secondary" }> = {
  met: { label: "Supported", variant: "success" },
  partial: { label: "Partly supported", variant: "warning" },
  not_evidenced: { label: "Not evidenced", variant: "secondary" },
};

/**
 * Asked for, never shown by default, so the reviewer reads the evidence first. "Use as a starting
 * point" fills the decision form; the reviewer still chooses, edits the feedback and submits.
 */
export function AiSuggestionPanel({ item, onUse }: { item: AssessmentItem; onUse: (s: EvidenceSuggestion) => void }) {
  const [open, setOpen] = useState(false);
  const s = useMemo(() => (open ? suggestDecision(item) : null), [open, item]);
  if (!s) {
    return (
      <Button type="button" size="sm" variant="secondary" onClick={() => setOpen(true)} aria-label={`Get AI suggestion for ${item.name}`}>
        <SparklesIcon aria-hidden />
        Get AI suggestion
      </Button>
    );
  }
  const asks = s.criteria.filter((r) => r.question);
  return (
    <section aria-label={`AI suggestion for ${item.name}`} className="space-y-3 rounded-xl border border-info-soft bg-info-soft/40 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="inline-flex items-center gap-2 font-bold text-navy">
          <SparklesIcon className="size-4" aria-hidden />
          AI suggestion
        </h3>
        <Badge variant="info">Advisory</Badge>
      </div>
      <p className="text-navy">
        <span className="font-bold">Suggested: {DECISION_LABEL[s.suggestion.decision]}</span>
        {s.suggestion.level === null ? "" : ` · ${levelLabel(s.suggestion.level)}`}
      </p>
      <p className="text-slate-600">
        {s.reason} {s.summary}
      </p>
      <ul className="space-y-2" aria-label="Required level criteria">
        {s.criteria.map((r) => (
          <li key={r.criterion.id} className="rounded-lg bg-white p-3">
            <p className="flex flex-wrap items-center gap-2 text-navy">
              <Badge variant={JUDGEMENT[r.judgement].variant}>{JUDGEMENT[r.judgement].label}</Badge>
              {r.criterion.text}
            </p>
            {r.quote ? (
              <blockquote className="mt-2 border-l-2 border-border-slate pl-3 text-slate-600">
                “{r.quote.text}”<span className="block text-xs text-slate-400">{r.quote.evidenceTitle}</span>
              </blockquote>
            ) : null}
          </li>
        ))}
      </ul>
      {asks.length ? (
        <div>
          <p className="font-bold text-navy">Questions to ask</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-slate-600">
            {asks.map((r) => (
              <li key={r.criterion.id}>{r.question}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="text-xs text-slate-500">{s.disclaimer}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={() => onUse(s)}>
          Use as a starting point
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Hide
        </Button>
      </div>
    </section>
  );
}
