import type { Metadata } from "next";
import { Suspense } from "react";

import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { BrowserOnly, WithdrawCvView } from "@/features/recruitment";

export const metadata: Metadata = {
  title: "Remove your CV",
};

type PageProps = {
  params: Promise<{ token: string }>;
};

/** Removes a CV from an organisation's CV bank: no BCMS login; the emailed link is the credential. */
export default function Page({ params }: PageProps) {
  // The token is only known per request, so it is read inside Suspense and the rest can prerender.
  return (
    <Suspense fallback={<LoadingSkeleton rows={3} className="w-full max-w-xl" />}>
      <Withdraw params={params} />
    </Suspense>
  );
}

async function Withdraw({ params }: PageProps) {
  const { token } = await params;
  return (
    <BrowserOnly>
      <WithdrawCvView token={token} />
    </BrowserOnly>
  );
}
