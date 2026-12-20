"use client";

import { CheckCircle2Icon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";

import { withdrawalFor, withdrawCv } from "../services/cv-bank";
import { RecruitmentError } from "../services/vacancies";

/** Public page from the CV bank email: the person removes their own CV. No BCMS login; the link is the credential. */
export function WithdrawCvView({ token }: { token: string }) {
  const [details] = useState(() => withdrawalFor(token));
  if (!details) return <InvalidLink />;
  return <WithdrawScreen organisationName={details.organisationName} fullName={details.fullName} onRemove={() => withdrawCv(token)} />;
}

export function InvalidLink() {
  return (
    <Card>
      <h1 className="text-xl font-bold text-navy">This link is not valid</h1>
      <p className="mt-2 text-sm text-slate-500">Your CV may already have been removed, or the time it was kept for has ended.</p>
    </Card>
  );
}

/**
 * Asks before removing the CV. BCMS's link does not say whose CV or which organisation, so
 * both are optional. `onRemove` throws a RecruitmentError with the reason when it cannot.
 */
export function WithdrawScreen({
  organisationName,
  fullName,
  onRemove,
}: {
  organisationName?: string;
  fullName?: string;
  onRemove: () => void | Promise<void>;
}) {
  const [done, setDone] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (done) {
    return (
      <Card>
        <p role="status" className="flex items-center gap-2 text-lg font-bold text-navy">
          <CheckCircle2Icon className="size-5 text-green-deep" aria-hidden />
          Your CV has been removed
        </p>
        <p className="mt-2 text-sm text-slate-600">
          {organisationName ?? "The organisation"} has deleted your CV from its CV bank. Any application you made for a specific vacancy is not
          affected.
        </p>
      </Card>
    );
  }

  const failed = (caught: unknown) => setError(caught instanceof RecruitmentError ? caught.message : "Something went wrong. Please try again.");

  return (
    <Card>
      {organisationName ? <p className="text-xs font-bold tracking-widest text-green-deep uppercase">{organisationName}</p> : null}
      <h1 className="mt-1 text-2xl font-bold text-navy">Remove your CV from our CV bank</h1>
      <p className="mt-3 text-sm text-slate-600">
        {fullName ? `${fullName}, your CV` : "Your CV"} is kept so our recruitment team can contact you about other roles. If you remove it, we delete it now and will not
        contact you about other roles. Any application you made for a specific vacancy is not affected.
      </p>
      {error ? (
        <p role="alert" className="mt-4 rounded-lg bg-error-soft px-3 py-2 text-sm text-error-soft-foreground">
          {error}
        </p>
      ) : null}
      <Button
        type="button"
        variant="destructive"
        className="mt-6"
        disabled={sending}
        onClick={() => {
          try {
            const removing = onRemove();
            if (!(removing instanceof Promise)) return setDone(true);
            setSending(true);
            removing.then(() => setDone(true), failed).finally(() => setSending(false));
          } catch (caught) {
            failed(caught);
          }
        }}
      >
        Remove my CV
      </Button>
    </Card>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return <main className="w-full max-w-xl rounded-2xl border border-border-slate bg-white p-6 shadow-sm sm:p-8">{children}</main>;
}
