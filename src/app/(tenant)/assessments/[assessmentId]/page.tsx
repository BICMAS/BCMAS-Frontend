import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveCycle } from "@/features/capability/components/live/live-cycles";
import { CycleDashboardView } from "@/features/ld";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "Assessment Cycle",
};

type PageProps = {
  params: Promise<{ assessmentId: string }>;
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
  const { assessmentId } = await params;
  return <LiveSwitch live={<LiveCycle cycleId={assessmentId} />} sample={<CycleDashboardView cycleId={assessmentId} />} />;
}
