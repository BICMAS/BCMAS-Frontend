import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveAssessment } from "@/features/capability/components/live/live-assessment";
import { AssessmentResultsView } from "@/features/me";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "Assessment Results",
};

type PageProps = {
  params: Promise<{ id: string }>;
};

// Reads URL data, so the page streams in behind its own Suspense boundary.
export default function AssessmentResultsPage(props: PageProps) {
  return (
    <PageSuspense>
      <AssessmentResultsPageContent {...props} />
    </PageSuspense>
  );
}

async function AssessmentResultsPageContent({ params }: PageProps) {
  const { id } = await params;
  return <LiveSwitch live={<LiveAssessment assessmentId={id} results />} sample={<AssessmentResultsView assessmentId={id} />} />;
}
