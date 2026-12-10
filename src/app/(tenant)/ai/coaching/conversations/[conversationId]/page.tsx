import type { Metadata } from "next";

import { ConversationView } from "@/features/ai";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = { title: "Coaching conversation" };

type PageProps = { params: Promise<{ conversationId: string }> };

// Reads URL data, so the page streams in behind its own Suspense boundary.
export default function CoachingConversationPage(props: PageProps) {
  return (
    <PageSuspense>
      <CoachingConversationPageContent {...props} />
    </PageSuspense>
  );
}

async function CoachingConversationPageContent({ params }: PageProps) {
  const { conversationId } = await params;
  return <ConversationView conversationId={conversationId} />;
}
