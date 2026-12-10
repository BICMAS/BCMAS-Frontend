import type { Metadata } from "next";

import { CandidateReportView } from "@/features/recruitment";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "Candidate Report",
};

type PageProps = {
  params: Promise<{ applicationId: string }>;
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
  const { applicationId } = await params;
  return <CandidateReportView applicationId={applicationId} />;
}
