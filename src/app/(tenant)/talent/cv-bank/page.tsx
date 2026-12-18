import type { Metadata } from "next";

import { AiActionsProvider } from "@/features/ai";
import { CvBankView } from "@/features/recruitment";

export const metadata: Metadata = {
  title: "CV Bank",
};

/** AI is used only to check CVs against a vacancy; the bank works without it. */
export default function Page() {
  return (
    <AiActionsProvider>
      <CvBankView />
    </AiActionsProvider>
  );
}
