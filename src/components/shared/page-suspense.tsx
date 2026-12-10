import { Suspense, type ReactNode } from "react";

import { LoadingSkeleton } from "@/components/shared/loading-skeleton";

/**
 * A page's own Suspense boundary, with the same skeleton as the tenant loading screen. Cache
 * Components needs one around anything that reads URL data (params, searchParams), cookies or
 * uncached fetches, so the page shell shows at once and the rest streams in.
 */
export function PageSuspense({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="space-y-6">
          <LoadingSkeleton rows={2} />
          <LoadingSkeleton variant="table" rows={5} />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}
