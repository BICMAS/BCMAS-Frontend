import type { Metadata } from "next";
import { PageSuspense } from "@/components/shared/page-suspense";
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

  const roles = await listRoles();
  return <RolesDirectoryView initialRoles={roles} initialStatus={initialStatus} />;
}
