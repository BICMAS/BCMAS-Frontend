import type { Metadata } from "next";

import { AiActionsProvider } from "@/features/ai";
import { AiBuilderView } from "@/features/assessment-library";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "AI Assessment Builder",
};

type PageProps = {
  params: Promise<{ assessmentId: string }>;
};

/** The builder calls the AI service (talent agent), so it needs the shared AI client. */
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
  return (
    <AiActionsProvider>
      <AiBuilderView assessmentId={assessmentId} />
    </AiActionsProvider>
  );
}
