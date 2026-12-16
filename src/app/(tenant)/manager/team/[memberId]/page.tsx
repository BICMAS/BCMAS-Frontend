import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveMemberDetail } from "@/features/manager/components/live-team";
import { MemberDetailView } from "@/features/manager";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "Member Detail",
};

type PageProps = {
  params: Promise<{ memberId: string }>;
};

// Reads URL data, so the page streams in behind its own Suspense boundary.
export default function Page(props: PageProps) {
  return (
    <PageSuspense>
      <PageContent {...props} />
    </PageSuspense>
  );
}

async function PageContent({ params }: PageProps) {
  const { memberId } = await params;
  return <LiveSwitch live={<LiveMemberDetail memberId={memberId} />} sample={<MemberDetailView memberId={memberId} />} />;
}
