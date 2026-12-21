import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveDevelopmentPlan, GrowthPathwayView } from "@/features/ld";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "Individual Growth Pathway",
};

type PageProps = {
  params: Promise<{ planId: string }>;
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
  const { planId } = await params;
  return <LiveSwitch live={<LiveDevelopmentPlan employeeId={planId} />} sample={<GrowthPathwayView planId={planId} />} />;
}
