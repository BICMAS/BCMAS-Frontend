"use client";

import { BriefcaseIcon, CalendarIcon, ChevronRightIcon, MapPinIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { LoadingSkeleton } from "@/components/shared/loading-skeleton";

import type { ResponseType } from "@/features/assessment-library/types";

import type { CandidateAssessment } from "../services/delivery";
import type { CandidateInterview } from "../services/interview";
import {
  applyToCareersVacancy,
  loadAssessmentLink,
  loadCareers,
  loadCareersVacancy,
  loadInterviewLink,
  reportAssessmentCamera,
  reportAssessmentEvent,
  reportInterviewCamera,
  reportInterviewEvent,
  startAssessmentLink,
  submitAssessmentLink,
  submitInterviewLink,
  withdrawFromCvBank,
  type BcmsCandidateAssessment,
  type BcmsCandidateInterview,
  type CareersPage,
} from "../services/live-public";
import { RecruitmentError, type PublicVacancy } from "../services/vacancies";
import { AssessmentLinkNotFound, AssessmentScreen } from "./candidate-assessment-view";
import { InterviewLinkNotFound, InterviewScreen } from "./candidate-interview-view";
import { ApplicationScreen, LinkNotFound } from "./public-application-view";
import { formatDate } from "./recruitment-shared";
import { InvalidLink, WithdrawScreen } from "./withdraw-cv-view";

/**
 * The candidate pages at the addresses BCMS emails, with BCMS's data on the same screens as the
 * sample pages. BCMS keeps assessment and interview answers only when they are submitted, so
 * until then they are kept in this browser (and survive a reload or a dropped connection).
 */

/** Loads once; `null` data with an error message when BCMS says no. */
function useLoaded<T>(load: () => Promise<T>, key: string) {
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null } | null>(null);
  useEffect(() => {
    let current = true;
    load().then(
      (data) => current && setState({ key, data, error: null }),
      (error: unknown) => current && setState({ key, data: null, error: error instanceof RecruitmentError ? error.message : "Could not load this page. Try again." }),
    );
    return () => {
      current = false;
    };
    // `load` changes every render; the key says when to load again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const settled = state?.key === key ? state : null;
  return { loading: settled === null, data: settled?.data ?? null, error: settled?.error ?? null, setData: (data: T) => setState({ key, data, error: null }) };
}

/** Answers kept in this browser until they are submitted. */
function useKept<T>(name: string, token: string, initial: T) {
  const key = `bcms-${name}-${token.slice(0, 24)}`;
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? { ...initial, ...(JSON.parse(raw) as T) } : initial;
    } catch {
      return initial;
    }
  });
  const update = useCallback(
    (next: (current: T) => T) =>
      setValue((current) => {
        const value = next(current);
        try {
          window.localStorage.setItem(key, JSON.stringify(value));
        } catch {
          /* Storage unavailable: the answers still apply on this page. */
        }
        return value;
      }),
    [key],
  );
  const forget = useCallback(() => {
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* Nothing kept. */
    }
  }, [key]);
  return [value, update, forget] as const;
}

const contact = (organisation: string) => `the recruitment team at ${organisation}`;

/* ── applying from the careers page ────────────────────────────────────── */

/** An organisation's careers page: its open vacancies, each linking to the vacancy and its application form. */
export function LiveCareersView({ slug }: { slug: string }) {
  const { loading, data, error } = useLoaded<CareersPage>(() => loadCareers(slug), slug);
  if (loading) return <LoadingSkeleton rows={4} className="w-full max-w-xl" />;
  if (!data) {
    return (
      <main className="w-full max-w-xl rounded-2xl border border-border-slate bg-white p-6 shadow-sm sm:p-8">
        <h1 className="text-xl font-bold text-navy">Careers page not found</h1>
        <p className="mt-2 text-sm text-slate-500">{error ?? "Please check the link, or contact the organisation that shared it."}</p>
      </main>
    );
  }
  return (
    <main className="w-full max-w-xl rounded-2xl border border-border-slate bg-white p-6 shadow-sm sm:p-8">
      <div className="flex items-center gap-3">
        {data.logo ? (
          // A BCMS logo through the pass-through, so next/image adds nothing.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={data.logo} alt="" className="size-12 rounded-lg object-contain" />
        ) : null}
        <div>
          <p className="text-xs font-bold tracking-widest text-green-deep uppercase">{data.organisationName}</p>
          <h1 className="mt-1 text-2xl font-bold text-navy">Open vacancies</h1>
        </div>
      </div>
      {data.vacancies.length === 0 ? (
        <p className="mt-6 text-sm text-slate-500">No open vacancies right now. Please check back later.</p>
      ) : (
        <ul className="mt-6 divide-y divide-border-slate rounded-xl border border-border-slate">
          {data.vacancies.map((v) => (
            <li key={v.id}>
              <Link
                href={`/careers/${encodeURIComponent(slug)}/vacancies/${v.id}`}
                className="flex items-center gap-3 p-4 transition-colors hover:bg-slate-50"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-navy">{v.title}</p>
                  <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-600">
                    {v.location ? (
                      <li className="flex items-center gap-1">
                        <MapPinIcon className="size-4" aria-hidden />
                        {v.location}
                      </li>
                    ) : null}
                    {v.department || v.employmentType ? (
                      <li className="flex items-center gap-1">
                        <BriefcaseIcon className="size-4" aria-hidden />
                        {[v.department, v.employmentType].filter(Boolean).join(" · ")}
                      </li>
                    ) : null}
                    {v.closingDate ? (
                      <li className="flex items-center gap-1">
                        <CalendarIcon className="size-4" aria-hidden />
                        Closes {formatDate(v.closingDate)}
                      </li>
                    ) : null}
                  </ul>
                </div>
                <ChevronRightIcon className="size-4 shrink-0 text-slate-400" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

export function LiveCareersApplicationView({ slug, id }: { slug: string; id: string }) {
  const { loading, data, error } = useLoaded<PublicVacancy>(() => loadCareersVacancy(slug, id), `${slug}/${id}`);
  if (loading) return <LoadingSkeleton rows={4} className="w-full max-w-xl" />;
  if (!data) return <LinkNotFound message={error ?? undefined} />;
  return <ApplicationScreen vacancy={data} onSubmit={(input, cvFile, keepCv) => applyToCareersVacancy(slug, id, input, cvFile, keepCv)} />;
}

/* ── removing a CV from the CV bank ────────────────────────────────────── */

export function LiveWithdrawCvView({ token }: { token: string }) {
  if (!token) return <InvalidLink />;
  return <WithdrawScreen onRemove={() => withdrawFromCvBank(token)} />;
}

/* ── assessment link ───────────────────────────────────────────────────── */

// Every BCMS question is answered by picking one option; true / false shows as two options.
const RESPONSE: Record<string, ResponseType> = {
  SITUATIONAL_JUDGEMENT: "sjt",
  MULTIPLE_CHOICE: "single_choice",
  TRUE_FALSE: "single_choice",
  WRITTEN: "case_response",
};
const ASSESSMENT_STATUS = { not_started: "invited", in_progress: "in_progress", submitted: "submitted", expired: "expired" } as const;

/** Answers are the chosen option's id, or a written answer's text. */
type KeptAttempt = { answers: Record<string, string>; flagged: string[]; position: number; agreed?: boolean; opened?: boolean };

/** The page's notes for HR; a lost one never stops the candidate. */
const quietly = (report: Promise<unknown>) => void report.catch(() => {});

export function LiveCandidateAssessmentView({ token }: { token: string }) {
  const { loading, data, error, setData } = useLoaded<BcmsCandidateAssessment>(() => loadAssessmentLink(token), token);
  const [kept, keep, forget] = useKept<KeptAttempt>("assessment", token, { answers: {}, flagged: [], position: 0 });
  const [now, setNow] = useState(() => Date.now());
  const submitting = useRef(false);

  const inProgress = data?.state === "in_progress";
  useEffect(() => {
    if (!inProgress) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [inProgress]);

  const remaining = data?.endsAt ? Math.max(0, Math.round((new Date(data.endsAt).getTime() - now) / 1000)) : null;

  const submit = useCallback(async () => {
    if (submitting.current || !data) return;
    submitting.current = true;
    try {
      await submitAssessmentLink(token, kept.answers);
      forget();
      setData({ ...data, state: "submitted", questions: undefined });
    } finally {
      submitting.current = false;
    }
  }, [data, forget, kept.answers, setData, token]);

  // When time runs out, the answers given so far are submitted.
  useEffect(() => {
    if (!inProgress || remaining !== 0) return;
    quietly(reportAssessmentEvent(token, "time_expired"));
    void submit().catch(() => {});
  }, [inProgress, remaining, submit, token]);

  // Tells HR the candidate opened the link (once from this browser).
  const open = data?.state === "not_started" || inProgress;
  useEffect(() => {
    if (!open || kept.opened) return;
    keep((k) => ({ ...k, opened: true }));
    quietly(reportAssessmentEvent(token, "opened"));
  }, [open, kept.opened, keep, token]);

  if (!token) return <AssessmentLinkNotFound />;
  if (loading) return <LoadingSkeleton rows={4} className="w-full max-w-2xl" />;
  if (!data) return <AssessmentLinkNotFound message={error ?? undefined} />;

  const items = (data.questions ?? []).map((q) => ({
    id: q.id,
    title: q.title,
    text: q.text,
    responseType: RESPONSE[q.responseType] ?? "single_choice",
    options: q.options,
  }));
  const written = new Set(items.filter((i) => i.responseType === "case_response").map((i) => i.id));
  const view: CandidateAssessment = {
    status: ASSESSMENT_STATUS[data.state],
    organisationName: data.organisation,
    vacancyTitle: data.vacancy,
    assessmentName: data.assessment.name,
    // The time allowed, with any extra minutes HR gave.
    durationMinutes: data.assessment.durationMinutes + (data.extraMinutes ?? 0),
    expiresAt: data.expiresAt,
    items,
    answers: Object.fromEntries(
      Object.entries(kept.answers).map(([id, value]) => [
        id,
        written.has(id) ? { text: value, savedAt: "" } : { optionId: value, savedAt: "" },
      ]),
    ),
    flagged: kept.flagged,
    position: kept.position,
    remainingSeconds: remaining,
    camera: { policy: data.camera ?? "off", waived: data.cameraWaived ?? false, agreed: kept.agreed ?? false },
    supportEmail: contact(data.organisation),
  };

  return (
    <AssessmentScreen
      token={token}
      view={view}
      actions={{
        start: async () => setData(await startAssessmentLink(token)),
        saveAnswer: (itemId, answer) => {
          const value = answer.optionId ?? answer.text;
          if (value === undefined) return;
          keep((k) => {
            const answers = { ...k.answers };
            if (value.trim()) answers[itemId] = value;
            else delete answers[itemId];
            return { ...k, answers };
          });
        },
        setPosition: (position) => keep((k) => ({ ...k, position })),
        toggleFlag: (itemId) =>
          keep((k) => ({ ...k, flagged: k.flagged.includes(itemId) ? k.flagged.filter((f) => f !== itemId) : [...k.flagged, itemId] })),
        submit,
        requestSupport: (message) => quietly(reportAssessmentEvent(token, "support_requested", message)),
        camera: {
          record: (on, note) => quietly(reportAssessmentCamera(token, on ? "on" : "off", note)),
          agree: () => {
            keep((k) => ({ ...k, agreed: true }));
            quietly(reportAssessmentCamera(token, "agreed"));
          },
          requestAlternative: (message) => quietly(reportAssessmentCamera(token, "alternative_requested", message)),
        },
      }}
    />
  );
}

/* ── written interview link ────────────────────────────────────────────── */

type KeptInterview = {
  started: boolean;
  mode: "voice" | "text" | null;
  answers: Record<string, { text: string; repeats: number }>;
  position: number;
  agreed?: boolean;
  opened?: boolean;
};

export function LiveCandidateInterviewView({ token }: { token: string }) {
  const { loading, data, error, setData } = useLoaded<BcmsCandidateInterview>(() => loadInterviewLink(token), token);
  const [kept, keep, forget] = useKept<KeptInterview>("interview", token, { started: false, mode: null, answers: {}, position: 0 });

  // Tells HR the candidate opened the link (once from this browser).
  const open = data?.state === "open";
  useEffect(() => {
    if (!open || kept.opened) return;
    keep((k) => ({ ...k, opened: true }));
    quietly(reportInterviewEvent(token, "opened"));
  }, [open, kept.opened, keep, token]);

  if (!token) return <InterviewLinkNotFound />;
  if (loading) return <LoadingSkeleton rows={4} className="w-full max-w-2xl" />;
  if (!data) return <InterviewLinkNotFound message={error ?? undefined} />;

  const view: CandidateInterview = {
    status: data.state === "open" ? (kept.started ? "in_progress" : "invited") : data.state,
    organisationName: data.organisation,
    vacancyTitle: data.vacancy,
    questionSetName: "",
    // BCMS sets no time; about three minutes a question.
    durationMinutes: Math.max(5, data.questions.length * 3),
    expiresAt: data.expiresAt,
    consentGiven: kept.started,
    answerMode: kept.mode,
    questions: data.questions.map((q) => ({ id: q.id, text: q.text, competency: "" })),
    answers: kept.answers,
    position: kept.position,
    camera: { policy: data.camera ?? "off", waived: data.cameraWaived ?? false, agreed: kept.agreed ?? false },
    supportEmail: contact(data.organisation),
  };

  return (
    <InterviewScreen
      token={token}
      view={view}
      actions={{
        written: true,
        giveConsent: (mode) => keep((k) => ({ ...k, mode })),
        start: () => keep((k) => ({ ...k, started: true })),
        saveAnswer: (id, text) => keep((k) => ({ ...k, answers: { ...k.answers, [id]: { text, repeats: k.answers[id]?.repeats ?? 0 } } })),
        setPosition: (position) => keep((k) => ({ ...k, position })),
        repeatQuestion: (id) =>
          keep((k) => ({ ...k, answers: { ...k.answers, [id]: { text: k.answers[id]?.text ?? "", repeats: (k.answers[id]?.repeats ?? 0) + 1 } } })),
        submit: async () => {
          await submitInterviewLink(token, Object.fromEntries(Object.entries(kept.answers).map(([id, a]) => [id, a.text])));
          forget();
          setData({ ...data, state: "submitted" });
        },
        declineConsent: (message) => quietly(reportInterviewEvent(token, "consent_declined", message)),
        reportProblem: (message, reschedule) =>
          quietly(reportInterviewEvent(token, reschedule ? "reschedule_requested" : "technical_issue", message)),
        camera: {
          record: (on, note) => quietly(reportInterviewCamera(token, on ? "on" : "off", note)),
          agree: () => {
            keep((k) => ({ ...k, agreed: true }));
            quietly(reportInterviewCamera(token, "agreed"));
          },
          requestAlternative: (message) => quietly(reportInterviewCamera(token, "alternative_requested", message)),
        },
      }}
    />
  );
}
