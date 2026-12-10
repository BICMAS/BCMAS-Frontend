import type { Metadata } from "next";

import { OrgAssessmentDetailsView } from "@/features/assessment-library";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "Organisation Assessment",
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
  return <OrgAssessmentDetailsView assessmentId={assessmentId} />;
}
