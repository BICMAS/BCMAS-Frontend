import type { Metadata } from "next";

import { RoleplayView } from "@/features/ai";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = { title: "Role-play practice" };

type PageProps = { params: Promise<{ sessionId: string }> };

// Reads URL data, so the page streams in behind its own Suspense boundary.
export default function RoleplaySessionPage(props: PageProps) {
  return (
    <PageSuspense>
      <RoleplaySessionPageContent {...props} />
    </PageSuspense>
  );
}

async function RoleplaySessionPageContent({ params }: PageProps) {
  const { sessionId } = await params;
  return <RoleplayView sessionId={sessionId} />;
}
