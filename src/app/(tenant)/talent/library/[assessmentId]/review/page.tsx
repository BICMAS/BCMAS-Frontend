import type { Metadata } from "next";

import { ReviewView } from "@/features/assessment-library";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "Assessment Review & Approval",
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
  return <ReviewView assessmentId={assessmentId} />;
}
