import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveAssessment } from "@/features/capability/components/live/live-assessment";
import { AvatarInterviewView } from "@/features/capability/components/ai-assessment";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "AI Avatar Interview",
};

type PageProps = {
  params: Promise<{ id: string }>;
};

// Reads URL data, so the page streams in behind its own Suspense boundary.
export default function AvatarInterviewPage(props: PageProps) {
  return (
    <PageSuspense>
      <AvatarInterviewPageContent {...props} />
    </PageSuspense>
  );
}

async function AvatarInterviewPageContent({ params }: PageProps) {
  const { id } = await params;
  return <LiveSwitch live={<LiveAssessment assessmentId={id} />} sample={<AvatarInterviewView assessmentId={id} />} />;
}
