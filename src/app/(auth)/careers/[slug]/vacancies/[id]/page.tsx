import type { Metadata } from "next";
import { Suspense } from "react";

import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { BrowserOnly, LiveCareersApplicationView } from "@/features/recruitment";

export const metadata: Metadata = {
  title: "Apply",
};

type PageProps = {
  params: Promise<{ slug: string; id: string }>;
};

/** A vacancy on an organisation's careers page (the link BCMS gives each published vacancy): no sign-in. */
export default function Page({ params }: PageProps) {
  // The vacancy is only known per request, so it is read inside Suspense and the rest can prerender.
  return (
    <Suspense fallback={<LoadingSkeleton rows={4} className="w-full max-w-2xl" />}>
      <Application params={params} />
    </Suspense>
  );
}

async function Application({ params }: PageProps) {
  const { slug, id } = await params;
  return (
    <BrowserOnly>
      <LiveCareersApplicationView slug={slug} id={id} />
    </BrowserOnly>
  );
}
