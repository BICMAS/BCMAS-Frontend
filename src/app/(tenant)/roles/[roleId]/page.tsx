import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { getRole, RoleDetailView } from "@/features/roles";
import { loadLiveRole } from "@/features/roles/services/live-role";
import { loadLiveStructure } from "@/features/organisation/services/live-structure";
import { indentedDepartments } from "@/features/organisation/services/department-tree";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "Role Detail",
};

type PageProps = {
  params: Promise<{ roleId: string }>;
};

const ROLE_ID = /^[A-Za-z0-9_-]{1,128}$/;

// Reads URL data, so the page streams in behind its own Suspense boundary.
export default function RoleDetailPage(props: PageProps) {
  return (
    <PageSuspense>
      <RoleDetailPageContent {...props} />
    </PageSuspense>
  );
}

async function RoleDetailPageContent({ params }: PageProps) {
  const { roleId } = await params;
  if (!ROLE_ID.test(roleId)) notFound();
  // Signed in live: the role comes from BCMS. Otherwise from the sample roles.
  const live = await loadLiveRole(roleId);
  if (live) {
    if (live.ok) {
      const structure = await loadLiveStructure();
      const departments = structure?.ok ? indentedDepartments(structure.departments).map(({ id, name, label }) => ({ id, name, label })) : [];
      const departmentName = departments.find((d) => d.id === live.role.departmentId)?.name ?? live.role.departmentName;
      return <RoleDetailView role={{ ...live.role, departmentName }} liveDepartments={departments} />;
    }
    if (live.status === 401) redirect(`/login?next=${encodeURIComponent(`/roles/${roleId}`)}`);
    // Only an unreachable BCMS is an error; any refusal (bad id, no access, missing) is "not found".
    if (live.status !== 502) notFound();
    throw new Error(live.message);
  }
  const role = await getRole(roleId);
  if (!role) notFound();
  return <RoleDetailView role={role} />;
}
