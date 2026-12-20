"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { toast } from "sonner";

import { BcmsProblem } from "@/components/bcms/parts";
import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { Badge } from "@/components/ui/badge";
import { liveAuthEnabled } from "@/features/authentication/services/live-auth";
import type { BcmsFailure } from "@/lib/bcms-client";
import { orgLibraryRevision, subscribeOrgLibrary } from "@/features/assessment-library/services/org-library";
import { useHydratedUser } from "@/features/talent/use-hydrated-user";
import { useSessionStore } from "@/stores/session-store";

import { loadLiveRecruitment } from "../services/live-recruitment";
import { RecruitmentError, recruitmentRevision, subscribeRecruitment } from "../services/vacancies";
import { VACANCY_STATUS_LABEL, type VacancyStatus } from "../types";

function subscribeAll(listener: () => void) {
  const a = subscribeRecruitment(listener);
  const b = subscribeOrgLibrary(listener);
  return () => {
    a();
    b();
  };
}

/** Re-renders when vacancies, applications or the organisation library change. */
export function useRecruitmentRevision() {
  return useSyncExternalStore(subscribeAll, () => recruitmentRevision() * 100_000 + orgLibraryRevision(), () => 0);
}

type Ctx = { organisationId: string; actor: string; userId: string };

function Gate({ portal, message, children }: { portal: string; message: string; children: (ctx: Ctx) => ReactNode }) {
  const user = useHydratedUser();
  const organisationId = useSessionStore((state) => state.organisationId);
  const signedInToBcms = useSessionStore((state) => state.liveUser !== null && !state.devPersona);
  if (!user) return null;
  if (user.portal !== portal) return <p className="text-sm text-slate-500">{message}</p>;
  const content = children({ organisationId, actor: user.name, userId: user.id });
  if (liveAuthEnabled() && signedInToBcms) return <LiveRecords organisationId={organisationId}>{content}</LiveRecords>;
  return <>{content}</>;
}

/** Signed in through BCMS: the organisation's recruitment records are loaded from BCMS first. */
function LiveRecords({ organisationId, children }: { organisationId: string; children: ReactNode }) {
  const [state, setState] = useState<{ organisationId: string; attempt: number; error: BcmsFailure | null; ready: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    loadLiveRecruitment(organisationId).then(
      () => current && setState({ organisationId, attempt, error: null, ready: true }),
      (error: unknown) => {
        if (!current) return;
        const failure = (error as BcmsFailure)?.ok === false ? (error as BcmsFailure) : null;
        setState({
          organisationId,
          attempt,
          ready: false,
          error: failure ?? { ok: false, status: 0, code: "ERROR", message: "Could not load recruitment from BCMS.", fields: {}, details: null },
        });
      },
    );
    return () => {
      current = false;
    };
  }, [organisationId, attempt]);

  const settled = state !== null && state.organisationId === organisationId && state.attempt === attempt;
  if (settled && state.error) return <BcmsProblem error={state.error} onRetry={() => setAttempt((n) => n + 1)} />;
  if (!settled || !state.ready) return <LoadingSkeleton variant="table" rows={5} />;
  return <>{children}</>;
}

/** HRBP-only recruitment screens. */
export function HrbpGate({ children }: { children: (ctx: Ctx) => ReactNode }) {
  return (
    <Gate portal="hr_ld_admin" message="Vacancy management is for HRBPs.">
      {children}
    </Gate>
  );
}

/** Hiring Manager screens (the Line Manager portal). */
export function HiringManagerGate({ children }: { children: (ctx: Ctx) => ReactNode }) {
  return (
    <Gate portal="line_manager" message="Vacancy approvals and hiring review are for Hiring Managers.">
      {children}
    </Gate>
  );
}

const VARIANT: Record<VacancyStatus, "secondary" | "warning" | "info" | "success" | "error"> = {
  draft: "warning",
  pending_approval: "info",
  approved: "info",
  published: "success",
  paused: "secondary",
  closed: "error",
};

export function VacancyStatusBadge({ status }: { status: VacancyStatus }) {
  return <Badge variant={VARIANT[status]}>{VACANCY_STATUS_LABEL[status]}</Badge>;
}

/**
 * Runs a recruitment command, the sample one or BCMS's, and reports the result. Resolves to true on
 * success. Use it for anything that can be live; runAction is for sample-only commands.
 */
export async function runCommand(fn: () => unknown, success: string) {
  try {
    await fn();
    toast.success(success);
    return true;
  } catch (error) {
    toast.error(error instanceof RecruitmentError ? error.message : "Something went wrong. Please try again.");
    return false;
  }
}

/** Runs a recruitment command and reports the result; returns true on success. */
export function runAction(fn: () => void, success: string) {
  try {
    fn();
    toast.success(success);
    return true;
  } catch (error) {
    toast.error(error instanceof RecruitmentError ? error.message : "Something went wrong. Please try again.");
    return false;
  }
}

export function formatDate(iso: string) {
  const date = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function formatDateTime(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
