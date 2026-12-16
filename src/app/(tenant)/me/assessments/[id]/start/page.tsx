import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveAssessment } from "@/features/capability/components/live/live-assessment";
import { AssessmentStartView } from "@/features/me";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "Assessment Start",
};

type PageProps = {
  params: Promise<{ id: string }>;
};

// Reads URL data, so the page streams in behind its own Suspense boundary.
export default function AssessmentStartPage(props: PageProps) {
  return (
    <PageSuspense>
      <AssessmentStartPageContent {...props} />
    </PageSuspense>
  );
}

async function AssessmentStartPageContent({ params }: PageProps) {
  const { id } = await params;
  return <LiveSwitch live={<LiveAssessment assessmentId={id} />} sample={<AssessmentStartView assessmentId={id} />} />;
}
