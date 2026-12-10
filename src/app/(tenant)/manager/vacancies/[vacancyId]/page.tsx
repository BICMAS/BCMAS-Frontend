import type { Metadata } from "next";

import { VacancyApprovalView } from "@/features/recruitment";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "Vacancy Approval",
};

type PageProps = {
  params: Promise<{ vacancyId: string }>;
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
  const { vacancyId } = await params;
  return <VacancyApprovalView vacancyId={vacancyId} />;
}
