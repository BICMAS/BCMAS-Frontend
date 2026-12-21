import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getRole, ProfileHistoryView } from "@/features/roles";
import { LiveProfileHistory } from "@/features/roles/components/live-profile-history";
import { isLiveRoleId } from "@/features/roles/services/live-role";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "Profile History",
};

type PageProps = {
  params: Promise<{ roleId: string }>;
};

// Reads URL data, so the page streams in behind its own Suspense boundary.
export default function ProfileHistoryPage(props: PageProps) {
  return (
    <PageSuspense>
      <ProfileHistoryPageContent {...props} />
    </PageSuspense>
  );
}

async function ProfileHistoryPageContent({ params }: PageProps) {
  const { roleId } = await params;
  // A BCMS role: its published profile versions.
  if (isLiveRoleId(roleId)) return <LiveProfileHistory roleId={roleId} />;
  const role = await getRole(roleId);
  if (!role) notFound();
  return <ProfileHistoryView role={role} />;
}
