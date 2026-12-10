import type { Metadata } from "next";

import { EvidenceReviewView } from "@/features/verification";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "Evidence Review",
};

type PageProps = {
  params: Promise<{ id: string }>;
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
  const { id } = await params;
  return <EvidenceReviewView evidenceId={id} />;
}
