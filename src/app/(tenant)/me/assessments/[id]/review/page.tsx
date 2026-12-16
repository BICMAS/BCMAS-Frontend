import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveAssessment } from "@/features/capability/components/live/live-assessment";
import { AssessmentReviewView } from "@/features/me";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "Assessment Review",
};

type PageProps = {
  params: Promise<{ id: string }>;
};

// Reads URL data, so the page streams in behind its own Suspense boundary.
export default function AssessmentReviewPage(props: PageProps) {
  return (
    <PageSuspense>
      <AssessmentReviewPageContent {...props} />
    </PageSuspense>
  );
}

async function AssessmentReviewPageContent({ params }: PageProps) {
  const { id } = await params;
  return <LiveSwitch live={<LiveAssessment assessmentId={id} />} sample={<AssessmentReviewView assessmentId={id} />} />;
}
