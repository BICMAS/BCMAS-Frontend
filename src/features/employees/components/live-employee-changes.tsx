"use client";

import { useState } from "react";

import { TextDialog } from "@/components/bcms/dialogs";
import { BcmsProblem, day, NativeSelect, Panel } from "@/components/bcms/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { bcmsSend } from "@/lib/bcms-client";
import { useBcms, useBcmsAction } from "@/lib/bcms-client/hooks";
import type { EmployeeChange } from "@/lib/bcms-client/types";
import { useSessionStore } from "@/stores/session-store";

const STATUS = { pending: ["Waiting", "warning"], approved: ["Approved", "success"], rejected: ["Rejected", "error"], cancelled: ["Cancelled", "secondary"] } as const;

/** Employee changes that need a second person (GET /employee-changes), and whether they need one at all. */
export function LiveEmployeeChanges({ onChanged }: { onChanged: () => void }) {
  const [status, setStatus] = useState("pending");
  const list = useBcms<{ changes: EmployeeChange[]; pendingCount: number }>(`/employee-changes?status=${status}`);
  const settings = useBcms<{ enabled: boolean }>("/employee-changes/settings");
  const isOrgAdmin = useSessionStore((s) => s.user.portal === "organisation_admin");
  const { busy, run } = useBcmsAction();
  const [rejecting, setRejecting] = useState<EmployeeChange | null>(null);

  async function act(change: EmployeeChange, action: "approve" | "reject" | "cancel", message: string, body?: unknown) {
    const reply = await run(() => bcmsSend("POST", `/employee-changes/${change.id}/${action}`, body), message);
    list.reload();
    if (reply.ok && action === "approve") onChanged();
    return reply.ok;
  }

  // Nothing to show when approvals are off, nobody is waiting and this person cannot turn them on.
  if (settings.data && !settings.data.enabled && !isOrgAdmin && !list.data?.pendingCount) return null;

  return (
    <Panel
      title={`Changes for approval${list.data?.pendingCount ? ` (${list.data.pendingCount})` : ""}`}
      description="New employees, imports, job role changes and removals can need a second person to approve them."
      actions={
        <>
          {isOrgAdmin && settings.data ? (
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <Switch
                checked={settings.data.enabled}
                disabled={busy}
                aria-label="Require approval for employee changes"
                onCheckedChange={(enabled) => {
                  void run(() => bcmsSend<{ enabled: boolean }>("PUT", "/employee-changes/settings", { enabled }), enabled ? "Approval is now required" : "Approval is no longer required").then(
                    (reply) => reply.ok && settings.setData(reply.data),
                  );
                }}
              />
              Require approval
            </label>
          ) : null}
          <NativeSelect aria-label="Show changes" className="h-8 w-auto text-xs" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="pending">Waiting</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="cancelled">Cancelled</option>
            <option value="all">All</option>
          </NativeSelect>
        </>
      }
    >
      {list.error ? <BcmsProblem error={list.error} onRetry={list.reload} /> : null}
      {list.loading && !list.data ? <p className="text-sm text-slate-500">Loading changes…</p> : null}
      {list.data?.changes.length === 0 ? <p className="text-sm text-slate-500">Nothing here.</p> : null}
      <ul className="divide-y divide-border-slate">
        {(list.data?.changes ?? []).map((change) => (
          <li key={change.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-bold text-navy">
                {change.summary} <Badge variant={STATUS[change.status][1]}>{STATUS[change.status][0]}</Badge>
              </p>
              <p className="text-xs text-slate-500">
                Submitted by {change.submittedBy?.name ?? "someone"} on {day(change.submittedAt)}
                {change.decidedBy ? ` · decided by ${change.decidedBy.name} on ${day(change.decidedAt)}` : ""}
                {change.decisionNote ? ` · “${change.decisionNote}”` : ""}
              </p>
              {change.status === "pending" && change.blocker ? <p className="text-xs text-slate-400">{change.blocker}</p> : null}
            </div>
            <div className="flex gap-2">
              {change.canDecide ? (
                <>
                  <Button type="button" size="sm" disabled={busy} onClick={() => void act(change, "approve", "Approved and applied")}>
                    Approve
                  </Button>
                  <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => setRejecting(change)}>
                    Reject
                  </Button>
                </>
              ) : null}
              {change.canCancel ? (
                <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void act(change, "cancel", "Change withdrawn")}>
                  Withdraw
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {rejecting ? (
        <TextDialog
          title="Reject this change?"
          description={rejecting.summary}
          label="Reason"
          submitLabel="Reject"
          maxLength={1000}
          destructive
          busy={busy}
          onClose={() => setRejecting(null)}
          onSubmit={(note) =>
            void act(rejecting, "reject", "Change rejected", note ? { note } : {}).then((ok) => ok && setRejecting(null))
          }
        />
      ) : null}
    </Panel>
  );
}
