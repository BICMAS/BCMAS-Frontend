"use client";

import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { toast } from "sonner";

import { BcmsProblem } from "@/components/bcms/parts";
import { LoadingSkeleton } from "@/components/shared/loading-skeleton";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { liveAuthEnabled } from "@/features/authentication/services/live-auth";
import { listRoleRecords } from "@/features/roles/services/mock-roles";
import { useHydratedUser } from "@/features/talent/use-hydrated-user";
import type { BcmsFailure } from "@/lib/bcms-client";
import { useSessionStore } from "@/stores/session-store";
import type { UserPortal } from "@/types";

import { libraryRevision, subscribeLibrary } from "../services/central-library";
import { liveJobRoleTitles, loadLiveAssessment, loadLiveLibrary } from "../services/live-library";
import {
  canApproveOrgAssessments,
  canManageOrgLibrary,
  copiesOfMaster,
  isLibraryLive,
  orgLibraryRevision,
  subscribeOrgLibrary,
} from "../services/org-library";
import { LibraryError } from "../services/versioning";
import { runCommand } from "./template-tabs";

function subscribeBoth(listener: () => void) {
  const a = subscribeOrgLibrary(listener);
  const b = subscribeLibrary(listener);
  return () => {
    a();
    b();
  };
}

/** Re-renders when either library changes (org screens also show published masters). */
export function useOrgLibraryRevision() {
  return useSyncExternalStore(subscribeBoth, () => orgLibraryRevision() * 100_000 + libraryRevision(), () => 0);
}

/** HRBP area, scoped to the signed-in organisation. `approvers` also lets the HR Admin in. */
export function OrgLibraryGate({
  children,
  approvers = false,
}: {
  children: (ctx: { organisationId: string; actor: string; portal: UserPortal }) => ReactNode;
  approvers?: boolean;
}) {
  const user = useHydratedUser();
  const organisationId = useSessionStore((state) => state.organisationId);
  const signedInToBcms = useSessionStore((state) => state.liveUser !== null && !state.devPersona);
  if (!user) return null;
  if (!canManageOrgLibrary(user.portal) && !(approvers && canApproveOrgAssessments(user.portal))) {
    return <p className="text-sm text-slate-500">The organisation assessment library is for HRBPs.</p>;
  }
  const content = children({ organisationId, actor: user.name, portal: user.portal });
  if (liveAuthEnabled() && signedInToBcms) return <LiveLibrary organisationId={organisationId}>{content}</LiveLibrary>;
  return <>{content}</>;
}

/** Loads the organisation's library from BCMS before showing the screen. */
function LiveLibrary({ organisationId, children }: { organisationId: string; children: ReactNode }) {
  const state = useLoad(() => loadLiveLibrary(organisationId), organisationId);
  return <Loaded state={state}>{children}</Loaded>;
}

/** Loads one assessment's questions from BCMS (the list has none). Shows the screen at once when not live. */
export function LiveAssessment({ organisationId, assessmentId, children }: { organisationId: string; assessmentId: string; children: ReactNode }) {
  if (!isLibraryLive()) return <>{children}</>;
  return (
    <LoadAssessment organisationId={organisationId} assessmentId={assessmentId}>
      {children}
    </LoadAssessment>
  );
}

function LoadAssessment({ organisationId, assessmentId, children }: { organisationId: string; assessmentId: string; children: ReactNode }) {
  const state = useLoad(() => loadLiveAssessment(organisationId, assessmentId), `${organisationId}:${assessmentId}`);
  return <Loaded state={state}>{children}</Loaded>;
}

type LoadState = { ready: boolean; error: BcmsFailure | null; retry: () => void };

function useLoad(load: () => Promise<void>, key: string): LoadState {
  const [state, setState] = useState<{ key: string; attempt: number; error: BcmsFailure | null; ready: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    load().then(
      () => current && setState({ key, attempt, error: null, ready: true }),
      (error: unknown) =>
        current &&
        setState({
          key,
          attempt,
          ready: false,
          error:
            error && typeof error === "object" && "ok" in error
              ? (error as BcmsFailure)
              : { ok: false, status: 0, code: "ERROR", message: "Could not load the assessment library. Try again.", fields: {}, details: null },
        }),
    );
    return () => {
      current = false;
    };
    // `load` changes every render; the key says when to load again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);
  const settled = state !== null && state.key === key && state.attempt === attempt;
  return { ready: settled && state.ready, error: settled ? state.error : null, retry: () => setAttempt((n) => n + 1) };
}

function Loaded({ state, children }: { state: LoadState; children: ReactNode }) {
  if (state.error) return <BcmsProblem error={state.error} onRetry={state.retry} />;
  if (!state.ready) return <LoadingSkeleton rows={4} />;
  return <>{children}</>;
}

/**
 * Runs a library command: the BCMS one when live (`live` is not null), else the sample one.
 * `after` runs once it succeeded.
 */
export function libraryCommand(live: (() => Promise<unknown>) | null, sample: () => void, success: string, after?: () => void) {
  if (!live) {
    if (runCommand(sample, success)) after?.();
    return;
  }
  live().then(
    () => {
      toast.success(success);
      after?.();
    },
    (error: unknown) => toast.error(error instanceof LibraryError ? error.message : "Something went wrong. Please try again."),
  );
}

/** Role titles from the organisation's role profiles, for the "Linked role" field. */
export function useRoleOptions() {
  // Live: BCMS's job roles, read with the library.
  return useMemo(() => (isLibraryLive() ? liveJobRoleTitles() : [...new Set(listRoleRecords().map((role) => role.title))].sort()), []);
}

/** "Use Template": name the organisation copy and optionally link it to a role. */
export function UseTemplateDialog({
  master,
  organisationId,
  onOpenChange,
  onConfirm,
}: {
  master: { templateId: string; name: string; version: string } | null;
  organisationId: string;
  onOpenChange: (open: boolean) => void;
  onConfirm: (input: { name: string; linkedRole: string | null }) => void;
}) {
  return (
    <Dialog open={master !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        {master ? (
          <UseTemplateForm
            key={master.templateId}
            master={master}
            organisationId={organisationId}
            onCancel={() => onOpenChange(false)}
            onConfirm={onConfirm}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function UseTemplateForm({
  master,
  organisationId,
  onCancel,
  onConfirm,
}: {
  master: { templateId: string; name: string; version: string };
  organisationId: string;
  onCancel: () => void;
  onConfirm: (input: { name: string; linkedRole: string | null }) => void;
}) {
  const roles = useRoleOptions();
  const [name, setName] = useState(`${master.name.replace(/ – Core$/, "")} – Custom`);
  const [role, setRole] = useState("");
  const existing = copiesOfMaster(organisationId, master.templateId);

  return (
    <>
      <DialogHeader>
        <DialogTitle>Use template</DialogTitle>
        <DialogDescription>
          Creates your organisation&apos;s own copy of {master.name}
          {master.version ? ` v${master.version}` : ""} as a draft. You can customise the
          copy freely. The BCMS master is never changed.
        </DialogDescription>
      </DialogHeader>
      {existing.length ? (
        <p className="rounded-lg bg-info-soft px-3 py-2 text-xs text-info-soft-foreground">
          Your organisation already has {existing.length === 1 ? "a copy" : `${existing.length} copies`} of this template:{" "}
          {existing.map((e) => e.name).join(", ")}.
        </p>
      ) : null}
      <label className="text-xs font-bold text-navy">
        Name of your copy
        <Input className="mt-1" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="text-xs font-bold text-navy">
        Linked role (optional)
        <Input
          className="mt-1"
          list="use-template-roles"
          value={role}
          placeholder="e.g. Sales Executive"
          onChange={(e) => setRole(e.target.value)}
        />
        <datalist id="use-template-roles">
          {roles.map((r) => (
            <option key={r} value={r} />
          ))}
        </datalist>
      </label>
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" disabled={!name.trim()} onClick={() => onConfirm({ name, linkedRole: role.trim() || null })}>
          Create organisation copy
        </Button>
      </DialogFooter>
    </>
  );
}
