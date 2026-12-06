import type { Metadata } from "next";

import { AiScoreQueueView } from "@/features/capability/components/ai-score-review";

export const metadata: Metadata = {
  title: "AI Score Review",
};

export default function Page() {
  return <AiScoreQueueView />;
}
