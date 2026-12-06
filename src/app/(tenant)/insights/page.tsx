import type { Metadata } from "next";

import { ExecutiveInsightsView } from "@/features/insights";

export const metadata: Metadata = {
  title: "Executive Insights",
};

export default function Page() {
  return <ExecutiveInsightsView />;
}
