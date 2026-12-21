"use client";

import { toast } from "sonner";

import { BcmsProblem } from "@/components/bcms/parts";
import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { bcmsSend } from "@/lib/bcms-client";
import { useBcms } from "@/lib/bcms-client/hooks";
import type { JobRoleDetail } from "@/lib/bcms-client/types";

import type { RoleProfileVersion } from "../types";
import { ProfileHistoryScreen } from "./profile-history-view";

/** A published version of a role's skills profile (`GET /job-roles/:id/profile/versions`). */
export type BcmsProfileVersion = {
  id: string;
  version: number;
  note: string | null;
  createdAt: string;
  createdBy: { id: string; name: string | null } | null;
  skillCount: number;
};

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** BCMS keeps a version each time a profile is published. */
export function versionFrom(v: BcmsProfileVersion): RoleProfileVersion {
  const skills = `${v.skillCount} skill${v.skillCount === 1 ? "" : "s"}`;
  return {
    id: v.id,
    version: `Version ${v.version}`,
    status: "published",
    changedBy: v.createdBy?.name ?? "Unknown",
    changedAt: DAY.format(new Date(v.createdAt)),
    summary: v.note ? `${v.note} (${skills})` : `Published with ${skills}.`,
  };
}

/** The role's published profile versions from BCMS, any of which can be restored as the draft. */
export function LiveProfileHistory({ roleId }: { roleId: string }) {
  const role = useBcms<{ jobRole: JobRoleDetail }>(`/job-roles/${roleId}`);
  const versions = useBcms<{ versions: BcmsProfileVersion[] }>(`/job-roles/${roleId}/profile/versions`);

  if (!role.data || !versions.data) {
    const failed = role.error ?? versions.error;
    return (
      <div className="space-y-8">
        <PageHeader title="Profile History & Audit" />
        {failed ? <BcmsProblem error={failed} onRetry={() => (role.reload(), versions.reload())} /> : <LoadingSkeleton variant="table" rows={4} />}
      </div>
    );
  }

  const list = versions.data.versions.map(versionFrom);
  return (
    <ProfileHistoryScreen
      key={list.map((v) => v.id).join()}
      roleId={roleId}
      title={role.data.jobRole.title}
      versions={list}
      restoreDescription={(version) =>
        `Restore ${version.version} as the current draft. The profile's skills, overview and job description are replaced, and it needs approving again before it is published.`
      }
      onRestore={async (version) => {
        const reply = await bcmsSend<{ jobRole: JobRoleDetail }>("POST", `/job-roles/${roleId}/profile/versions/${version.id}/restore`);
        if (!reply.ok) {
          toast.error(reply.message);
          return null;
        }
        role.setData({ jobRole: reply.data.jobRole });
        toast.success(`Restored ${version.version} as a draft`);
        return list;
      }}
    />
  );
}
