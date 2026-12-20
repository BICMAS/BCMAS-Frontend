"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { LoadingSkeleton } from "@/components/shared/loading-skeleton";

import type { ResponseType } from "@/features/assessment-library/types";

import type { CandidateAssessment } from "../services/delivery";
import type { CandidateInterview } from "../services/interview";
import {
  applyToCareersVacancy,
  loadAssessmentLink,
  loadCareersVacancy,
  loadInterviewLink,
  startAssessmentLink,
  submitAssessmentLink,
  submitInterviewLink,
  withdrawFromCvBank,
  type BcmsCandidateAssessment,
  type BcmsCandidateInterview,
} from "../services/live-public";
import { RecruitmentError, type PublicVacancy } from "../services/vacancies";
import { AssessmentLinkNotFound, AssessmentScreen } from "./candidate-assessment-view";
import { InterviewLinkNotFound, InterviewScreen } from "./candidate-interview-view";
import { ApplicationScreen, LinkNotFound } from "./public-application-view";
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
const RESPONSE: Record<string, ResponseType> = { SITUATIONAL_JUDGEMENT: "sjt", MULTIPLE_CHOICE: "single_choice", TRUE_FALSE: "single_choice" };
const ASSESSMENT_STATUS = { not_started: "invited", in_progress: "in_progress", submitted: "submitted", expired: "expired" } as const;

type KeptAttempt = { answers: Record<string, string>; flagged: string[]; position: number };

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
    if (inProgress && remaining === 0) void submit().catch(() => {});
  }, [inProgress, remaining, submit]);

  if (!token) return <AssessmentLinkNotFound />;
  if (loading) return <LoadingSkeleton rows={4} className="w-full max-w-2xl" />;
  if (!data) return <AssessmentLinkNotFound message={error ?? undefined} />;

  const view: CandidateAssessment = {
    status: ASSESSMENT_STATUS[data.state],
    organisationName: data.organisation,
    vacancyTitle: data.vacancy,
    assessmentName: data.assessment.name,
    durationMinutes: data.assessment.durationMinutes,
    expiresAt: data.expiresAt,
    items: (data.questions ?? []).map((q) => ({ id: q.id, title: q.title, text: q.text, responseType: RESPONSE[q.responseType] ?? "single_choice", options: q.options })),
    answers: Object.fromEntries(Object.entries(kept.answers).map(([id, optionId]) => [id, { optionId, savedAt: "" }])),
    flagged: kept.flagged,
    position: kept.position,
    remainingSeconds: remaining,
    camera: { policy: "off", waived: false, agreed: false },
    supportEmail: contact(data.organisation),
  };

  return (
    <AssessmentScreen
      token={token}
      view={view}
      actions={{
        start: async () => setData(await startAssessmentLink(token)),
        saveAnswer: (itemId, answer) => {
          if (answer.optionId) keep((k) => ({ ...k, answers: { ...k.answers, [itemId]: answer.optionId! } }));
        },
        setPosition: (position) => keep((k) => ({ ...k, position })),
        toggleFlag: (itemId) =>
          keep((k) => ({ ...k, flagged: k.flagged.includes(itemId) ? k.flagged.filter((f) => f !== itemId) : [...k.flagged, itemId] })),
        submit,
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
};

export function LiveCandidateInterviewView({ token }: { token: string }) {
  const { loading, data, error, setData } = useLoaded<BcmsCandidateInterview>(() => loadInterviewLink(token), token);
  const [kept, keep, forget] = useKept<KeptInterview>("interview", token, { started: false, mode: null, answers: {}, position: 0 });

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
    camera: { policy: "off", waived: false, agreed: false },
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
      }}
    />
  );
}
