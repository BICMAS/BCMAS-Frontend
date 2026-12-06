import type { Metadata } from "next";

import { AiScoreReviewView } from "@/features/capability/components/ai-score-review";

export const metadata: Metadata = {
  title: "AI Score Review",
};

type PageProps = {
  params: Promise<{ id: string }>;
};

export default async function AiScoreReviewPage({ params }: PageProps) {
  const { id } = await params;
  return <AiScoreReviewView assessmentId={id} />;
}
