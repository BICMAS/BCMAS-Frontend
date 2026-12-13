import type { Metadata } from "next";

import { CvBankView } from "@/features/recruitment";

export const metadata: Metadata = {
  title: "CV Bank",
};

export default function Page() {
  return <CvBankView />;
}
