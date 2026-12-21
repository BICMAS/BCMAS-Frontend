import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveGoal, GrowthJourneyView } from "@/features/me";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "Growth Journey",
};

type PageProps = {
  params: Promise<{ goalId: string }>;
};

// Reads URL data, so the page streams in behind its own Suspense boundary.
export default function GrowthJourneyPage(props: PageProps) {
  return (
    <PageSuspense>
      <GrowthJourneyPageContent {...props} />
    </PageSuspense>
  );
}

async function GrowthJourneyPageContent({ params }: PageProps) {
  const { goalId } = await params;
  return <LiveSwitch live={<LiveGoal goalId={goalId} />} sample={<GrowthJourneyView goalId={goalId} />} />;
}
