import type { Metadata } from "next";

import { TakeAssessmentView } from "@/features/ai";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = { title: "Assessment" };

type PageProps = { params: Promise<{ assessmentId: string }> };

// Reads URL data, so the page streams in behind its own Suspense boundary.
export default function TakeAssessmentPage(props: PageProps) {
  return (
    <PageSuspense>
      <TakeAssessmentPageContent {...props} />
    </PageSuspense>
  );
}

async function TakeAssessmentPageContent({ params }: PageProps) {
  const { assessmentId } = await params;
  return <TakeAssessmentView assessmentId={assessmentId} />;
}
