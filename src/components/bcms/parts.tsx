"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentProps, ReactNode } from "react";

import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { Button } from "@/components/ui/button";
import type { BcmsFailure } from "@/lib/bcms-client";
import { levelText } from "@/lib/bcms-client/levels";
import type { BcmsResource } from "@/lib/bcms-client/hooks";
import type { AssessmentStatus, MappingStatus, ProfileStatus } from "@/lib/bcms-client/types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

/** Why BCMS did not answer, with the way forward: sign in again, or try again. */
export function BcmsProblem({ error, onRetry }: { error: BcmsFailure; onRetry?: () => void }) {
  const pathname = usePathname();
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-border-slate bg-white p-6 text-sm text-slate-600">
      <p>{error.status === 403 && error.code === "FORBIDDEN" ? `Your access role does not include this. ${error.message}` : error.message}</p>
      {error.status === 401 ? (
        <Link href={`/login?next=${encodeURIComponent(pathname ?? "/")}`} className="font-bold text-navy underline">
          Sign in again
        </Link>
      ) : onRetry && error.status !== 403 && error.status !== 404 ? (
        <Button type="button" size="sm" variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

/** A resource's content once loaded; a skeleton before, the problem when it failed. */
export function Loaded<T>({ resource, children, rows = 4 }: { resource: BcmsResource<T>; children: (data: T) => ReactNode; rows?: number }) {
  if (resource.data !== null) return children(resource.data);
  if (resource.error) return <BcmsProblem error={resource.error} onRetry={resource.reload} />;
  return <LoadingSkeleton variant="table" rows={rows} />;
}

export function Panel({ title, description, actions, children, className }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cn("rounded-xl border border-border-slate bg-white p-6 shadow-card", className)}>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="font-bold text-navy">{title}</h2>
          {description ? <p className="mt-1 text-sm text-slate-500">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function NativeSelect({ className, ...props }: ComponentProps<"select">) {
  return (
    <select
      className={cn(
        "h-11 w-full rounded-lg border border-border-slate bg-white px-3 text-sm text-navy outline-none focus-visible:ring-2 focus-visible:ring-navy disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

type BadgeVariant = ComponentProps<typeof Badge>["variant"];

const MAPPING: Record<MappingStatus, [string, BadgeVariant]> = {
  aligned: ["Aligned", "success"],
  pending: ["Pending", "warning"],
  unmapped: ["Unmapped", "secondary"],
  exception: ["Exception", "error"],
};
export const MappingBadge = ({ status }: { status: MappingStatus }) => <Badge variant={MAPPING[status]?.[1] ?? "secondary"}>{MAPPING[status]?.[0] ?? status}</Badge>;

const PROFILE: Record<ProfileStatus, [string, BadgeVariant]> = {
  not_profiled: ["Not profiled", "secondary"],
  draft: ["Draft", "secondary"],
  awaiting_review: ["Awaiting review", "warning"],
  changes_requested: ["Changes requested", "error"],
  approved: ["Approved", "success"],
  published: ["Published", "success"],
};
export const ProfileBadge = ({ status }: { status: ProfileStatus }) => <Badge variant={PROFILE[status]?.[1] ?? "secondary"}>{PROFILE[status]?.[0] ?? status}</Badge>;

const ASSESSMENT: Record<AssessmentStatus, [string, BadgeVariant]> = {
  not_started: ["Not started", "secondary"],
  in_progress: ["In progress", "info"],
  submitted: ["With reviewer", "warning"],
  released: ["Results released", "success"],
};
export const AssessmentBadge = ({ status }: { status: AssessmentStatus }) => <Badge variant={ASSESSMENT[status]?.[1] ?? "secondary"}>{ASSESSMENT[status]?.[0] ?? status}</Badge>;

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** "2026-11-30" or a full timestamp as "30 Nov 2026"; a dash when empty. */
export function day(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : DAY.format(date);
}

/** A pick list of levels. `from` 0 includes "None". */
export function LevelSelect({ from = 1, to = 7, value, onChange, placeholder = "Choose a level", ...props }: { from?: number; to?: number; value: number | null; onChange: (level: number | null) => void; placeholder?: string } & Omit<ComponentProps<"select">, "value" | "onChange">) {
  return (
    <NativeSelect {...props} value={value ?? ""} onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}>
      <option value="">{placeholder}</option>
      {Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i).map((level) => (
        <option key={level} value={level}>
          {levelText(level)}
        </option>
      ))}
    </NativeSelect>
  );
}
