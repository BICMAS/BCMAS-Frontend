import { redirect } from "next/navigation";

import { PageHeader } from "@/components/shared/page-header";

/** Shown instead of a page BCMS could not fill. A signed-out person goes to sign-in and comes back. */
export function LiveProblem({ title, path, problem }: { title: string; path: string; problem: { status: number; message: string } }) {
  if (problem.status === 401) redirect(`/login?next=${encodeURIComponent(path)}`);
  return (
    <div className="space-y-6">
      <PageHeader title={title} />
      <p role="alert" className="rounded-xl border border-border-slate bg-white p-6 text-sm text-slate-600">
        {problem.status === 403 ? "Your access role does not include the organisation structure (structure.view)." : problem.message}
      </p>
    </div>
  );
}
