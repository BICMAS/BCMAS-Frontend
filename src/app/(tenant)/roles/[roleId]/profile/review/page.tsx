import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getRole, ProfileReviewView } from "@/features/roles";
import { LiveRoleProfile } from "@/features/roles/components/live-role-profile";
import { isLiveRoleId } from "@/features/roles/services/live-role";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "Profile Builder — Review",
};

type PageProps = {
  params: Promise<{ roleId: string }>;
};

// Reads URL data, so the page streams in behind its own Suspense boundary.
export default function ProfileReviewPage(props: PageProps) {
  return (
    <PageSuspense>
      <ProfileReviewPageContent {...props} />
    </PageSuspense>
  );
}

async function ProfileReviewPageContent({ params }: PageProps) {
  const { roleId } = await params;
  // A BCMS role: one screen for writing, reviewing and approving its profile.
  if (isLiveRoleId(roleId)) return <LiveRoleProfile roleId={roleId} />;
  const role = await getRole(roleId);
  if (!role) notFound();
  return <ProfileReviewView role={role} />;
}
