import type { Metadata } from "next";
import { Suspense } from "react";

import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { BrowserOnly, LiveCareersView } from "@/features/recruitment";

export const metadata: Metadata = {
  title: "Careers",
};

type PageProps = {
  params: Promise<{ slug: string }>;
};

/** An organisation's careers page, listing its open vacancies: no sign-in. */
export default function Page({ params }: PageProps) {
  // The organisation is only known per request, so it is read inside Suspense and the rest can prerender.
  return (
    <Suspense fallback={<LoadingSkeleton rows={4} className="w-full max-w-xl" />}>
      <Careers params={params} />
    </Suspense>
  );
}

async function Careers({ params }: PageProps) {
  const { slug } = await params;
  return (
    <BrowserOnly>
      <LiveCareersView slug={slug} />
    </BrowserOnly>
  );
}
