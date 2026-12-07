import type { Metadata } from "next";

import { AvatarInterviewView } from "@/features/capability/components/ai-assessment";

export const metadata: Metadata = {
  title: "AI Avatar Interview",
};

type PageProps = {
  params: Promise<{ id: string }>;
};

export default async function AvatarInterviewPage({ params }: PageProps) {
  const { id } = await params;
  return <AvatarInterviewView assessmentId={id} />;
}
