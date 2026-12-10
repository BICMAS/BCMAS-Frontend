import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getRole, ProfileSetupView } from "@/features/roles";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "Profile Builder — Setup",
};

type PageProps = {
  params: Promise<{ roleId: string }>;
};

// Reads URL data, so the page streams in behind its own Suspense boundary.
export default function ProfileSetupPage(props: PageProps) {
  return (
    <PageSuspense>
      <ProfileSetupPageContent {...props} />
    </PageSuspense>
  );
}

async function ProfileSetupPageContent({ params }: PageProps) {
  const { roleId } = await params;
  const role = await getRole(roleId);
  if (!role) notFound();
  return <ProfileSetupView role={role} />;
}
