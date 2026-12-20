import type { Metadata } from "next";
import { Suspense } from "react";

import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { BrowserOnly, LiveCandidateInterviewView } from "@/features/recruitment";

export const metadata: Metadata = {
  title: "Interview",
};

type PageProps = {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

/** A candidate's written interview from BCMS (/candidate/interview?token=…). No sign-in: the emailed link's token is the credential. */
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
      <LiveCandidateInterviewView token={typeof token === "string" ? token : ""} />
    </BrowserOnly>
  );
}
