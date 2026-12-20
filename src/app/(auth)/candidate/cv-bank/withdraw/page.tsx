import type { Metadata } from "next";
import { Suspense } from "react";

import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { BrowserOnly, LiveWithdrawCvView } from "@/features/recruitment";

export const metadata: Metadata = {
  title: "Remove your CV",
};

type PageProps = {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

/** Removes a CV from an organisation's CV bank (/candidate/cv-bank/withdraw?token=…). No sign-in: the emailed link's token is the credential. */
export default function Page({ searchParams }: PageProps) {
  // The token is only known per request, so it is read inside Suspense and the rest can prerender.
  return (
    <Suspense fallback={<LoadingSkeleton rows={4} className="w-full max-w-2xl" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}

async function Content({ searchParams }: PageProps) {
  const { token } = await searchParams;
  return (
    <BrowserOnly>
      <LiveWithdrawCvView token={typeof token === "string" ? token : ""} />
    </BrowserOnly>
  );
}
