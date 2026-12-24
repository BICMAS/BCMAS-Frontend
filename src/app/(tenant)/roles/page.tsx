import type { Metadata } from "next";
import { PageSuspense } from "@/components/shared/page-suspense";
import { LiveProblem } from "@/features/organisation/components/live-problem";
import { loadLiveStructure } from "@/features/organisation/services/live-structure";
import { indentedDepartments } from "@/features/organisation/services/department-tree";
import { listRoles, RolesDirectoryView } from "@/features/roles";

export const metadata: Metadata = {
  title: "Roles Directory",
};

const ROLE_STATUSES = [
  "draft",
  "awaiting_review",
  "approved",
  "approved,published",
  "changes_requested",
  "published",
];

type SearchParams = Promise<{ status?: string | string[] }>;

export default function RolesPage({ searchParams }: { searchParams: SearchParams }) {
  // ?status= is URL data, so the directory streams in behind a placeholder.
  return (
    <PageSuspense>
      <RolesDirectory searchParams={searchParams} />
    </PageSuspense>
  );
}

async function RolesDirectory({ searchParams }: { searchParams: SearchParams }) {
  const { status } = await searchParams;
  const initialStatus =
    typeof status === "string" && ROLE_STATUSES.includes(status)
      ? status
      : undefined;

  // Signed in live: the job roles from BCMS. Otherwise the sample roles.
  const live = await loadLiveStructure();
  if (live && !live.ok) return <LiveProblem title="Roles Directory" path="/roles" problem={live} />;
  if (live) {
    const departments = indentedDepartments(live.departments).map(({ id, name, label }) => ({ id, name, label }));
    return <RolesDirectoryView initialRoles={live.roles} initialStatus={initialStatus} liveDepartments={departments} />;
  }
  const roles = await listRoles();
  return <RolesDirectoryView initialRoles={roles} initialStatus={initialStatus} />;
}
