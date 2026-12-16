import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveTemplate } from "@/features/assessment-library/components/live-templates";
import { TemplateDetailsView } from "@/features/assessment-library";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "Assessment Template Details",
};

type PageProps = {
  params: Promise<{ templateId: string }>;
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
  const { templateId } = await params;
  return <LiveSwitch live={<LiveTemplate templateId={templateId} />} sample={<TemplateDetailsView templateId={templateId} />} />;
}
