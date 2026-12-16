"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCwIcon } from "lucide-react";
import { toast } from "sonner";

import { FormDialog } from "@/components/bcms/dialogs";
import { Button } from "@/components/ui/button";
import { getBcmsOrganisation, listBcmsOrganisations } from "@/features/platform/services/bcms-organisations";
import type { BcmsOrganisation } from "@/lib/bcms-api";
import { bcmsSend } from "@/lib/bcms-client";
import { useBcmsAction } from "@/lib/bcms-client/hooks";

type DraftsState =
  | { state: "loading" }
  | { state: "loaded"; drafts: BcmsOrganisation[] }
  | { state: "failed"; message: string };

/**
 * Organisation drafts in BCMS (`GET /organisations?status=draft`). Continue loads one in full
 * (`GET /organisations/{id}`) for the provisioning form. `version` changes reload the list.
 */
export function BcmsDrafts({
  version,
  continuingId,
  onContinue,
}: {
  version: number;
  continuingId: string | null;
  onContinue: (draft: BcmsOrganisation) => void;
}) {
  const [drafts, setDrafts] = useState<DraftsState>({ state: "loading" });
  const [opening, setOpening] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<BcmsOrganisation | null>(null);
  const { busy, run } = useBcmsAction();

  const show = useCallback((result: Awaited<ReturnType<typeof listBcmsOrganisations>>) => {
    setDrafts(result.ok ? { state: "loaded", drafts: result.organisations } : { state: "failed", message: result.message });
  }, []);

  const reload = useCallback(() => {
    setDrafts({ state: "loading" });
    void listBcmsOrganisations({ status: "draft" }).then(show);
  }, [show]);

  useEffect(() => {
    let current = true;
    void listBcmsOrganisations({ status: "draft" }).then((result) => {
      if (current) show(result);
    });
    return () => {
      current = false;
    };
  }, [show, version]);

  async function open(id: string) {
    setOpening(id);
    try {
      const result = await getBcmsOrganisation(id);
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      onContinue(result.organisation);
    } finally {
      setOpening(null);
    }
  }

  return (
    <section className="mb-8 rounded-2xl border border-border-slate bg-white p-6 shadow-sm" aria-labelledby="bcms-drafts-title">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="bcms-drafts-title" className="text-sm font-bold tracking-wider text-navy uppercase">
            Drafts in BCMS
          </h2>
          <p className="mt-1 text-xs text-slate-500">Organisations saved part-way. Continue one to finish filling it in.</p>
        </div>
        <Button type="button" variant="secondary" size="sm" className="gap-2" disabled={drafts.state === "loading"} onClick={reload}>
          <RefreshCwIcon className="size-3.5" aria-hidden />
          Refresh
        </Button>
      </div>

      <div aria-live="polite" aria-busy={drafts.state === "loading"} className="mt-4">
        {drafts.state === "loading" ? <p className="text-xs text-slate-500">Loading drafts…</p> : null}
        {drafts.state === "failed" ? <p className="text-xs font-bold text-error">{drafts.message}</p> : null}
        {drafts.state === "loaded" && drafts.drafts.length === 0 ? <p className="text-xs text-slate-500">No drafts.</p> : null}
        {drafts.state === "loaded" && drafts.drafts.length > 0 ? (
          <ul className="divide-y divide-border-slate">
            {drafts.drafts.map((draft) => (
              <li key={draft.id} className="flex items-center justify-between gap-3 py-3">
                <div>
                  <p className="text-sm font-bold text-navy">{draft.name}</p>
                  <p className="font-mono text-[10px] text-slate-400">
                    {[draft.slug, draft.subscriptionTier, draft.admin.name ?? draft.admin.email].filter(Boolean).join(" · ") || draft.id}
                  </p>
                </div>
                {continuingId === draft.id ? (
                  <span className="text-[10px] font-bold tracking-wide text-slate-400 uppercase">In the form below</span>
                ) : (
                  <div className="flex gap-4">
                  <button
                    type="button"
                    className="text-[10px] font-bold tracking-wide text-error uppercase disabled:opacity-50"
                    disabled={opening !== null}
                    onClick={() => setDeleting(draft)}
                    aria-label={`Delete ${draft.name}`}
                  >
                    Delete
                  </button>
                  <button
                    type="button"
                    className="text-[10px] font-bold tracking-wide text-navy uppercase disabled:opacity-50"
                    disabled={opening !== null}
                    onClick={() => void open(draft.id)}
                    aria-label={`Continue ${draft.name}`}
                  >
                    {opening === draft.id ? "Opening…" : "Continue"}
                  </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {deleting ? (
        <FormDialog
          title={`Delete the draft “${deleting.name}”?`}
          description="Only the draft is deleted. It cannot be brought back."
          submitLabel="Delete draft"
          destructive
          busy={busy}
          onClose={() => setDeleting(null)}
          onSubmit={() =>
            void run(() => bcmsSend("DELETE", `/organisations/${deleting.id}`), "Draft deleted").then((reply) => {
              if (reply.ok) setDeleting(null);
              reload();
            })
          }
        />
      ) : null}
    </section>
  );
}
