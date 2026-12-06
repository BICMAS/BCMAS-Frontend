import type { Metadata } from "next";

import { AiAssessmentView } from "@/features/capability/components/ai-assessment";

export const metadata: Metadata = {
  title: "AI Capability Assessment",
};

type PageProps = {
  params: Promise<{ id: string }>;
};

export default async function AiAssessmentPage({ params }: PageProps) {
  const { id } = await params;
  return <AiAssessmentView assessmentId={id} />;
}
