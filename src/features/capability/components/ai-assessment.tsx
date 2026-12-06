"use client";

import Link from "next/link";
import { KeyboardIcon, MicIcon, MicOffIcon, RotateCcwIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { CoachStage, type CoachPresence } from "@/features/ai/components/coaching/coach-stage";
import { useCoachSpeech, useSpeechInput } from "@/features/ai/components/coaching/coach-voice";
import { cn } from "@/lib/utils";
import type { MockUser } from "@/types/user";

import { AI_ASSESSOR, MAX_AI_ANSWER } from "../services/ai-assessor";
import { aiAssessmentClosed, myAssessment, saveAiAnswer, selfAssessmentEnds, startAiAssessment, submitAiAssessment } from "../services/capability";
import type { CapabilityAssessment } from "../types";
import { formatDay, runCapability, WithCapabilityUser } from "../use-capability";
import { NoAssessment } from "./self-assessment";

/** Part 2 of the capability assessment: the avatar assessor asks about every skill. */
export function AiAssessmentView({ assessmentId }: { assessmentId: string }) {
  return <WithCapabilityUser>{(user) => <AiAssessment user={user} routeId={assessmentId} />}</WithCapabilityUser>;
}

function Card({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-3xl space-y-4 rounded-2xl border border-border-slate bg-white p-8">
      <h1 className="text-xl font-bold text-navy">{title}</h1>
      {children}
    </div>
  );
}

function AiAssessment({ user, routeId }: { user: MockUser; routeId: string }) {
  const a = myAssessment(user);
  if (!a) return <NoAssessment />;
  const ai = a.ai;
  const back = (
    <Link href={`/me/assessments/${routeId}/results`} className={cn(buttonVariants({ variant: "secondary" }))}>
      View progress
    </Link>
  );
  if (!ai) return <Card title="There is no AI assessment in this cycle">{back}</Card>;
  if (!a.submittedAt) {
    return (
      <Card title="Submit your self-assessment first">
        <p className="text-sm text-slate-500">The AI capability assessment is part 2. It opens once your self-assessment is submitted.</p>
        <Link href={`/me/assessments/${routeId}/start`} className={cn(buttonVariants())}>
          Continue self-assessment
        </Link>
      </Card>
    );
  }
  if (ai.submittedAt) {
    return (
      <Card title="You have submitted the AI assessment">
        <p className="text-sm text-slate-500">
          {ai.status === "reviewed"
            ? `The HRBP has checked the AI's scores. ${a.reviewer.name} now verifies your assessment.`
            : "The HRBP is checking the AI's recommended scores. Then your reviewer verifies your assessment."}{" "}
          You will see your results when they are released.
        </p>
        {back}
      </Card>
    );
  }
  if (aiAssessmentClosed(a)) {
    return (
      <Card title="The AI assessment has closed">
        <p className="text-sm text-slate-500">Ask {a.reviewer.name} or your HR Admin for an extension.</p>
        {back}
      </Card>
    );
  }
  return ai.status === "assigned" ? <Intro user={user} assessment={a} /> : <Session user={user} assessment={a} routeId={routeId} />;
}

function Intro({ user, assessment: a }: { user: MockUser; assessment: CapabilityAssessment }) {
  const ends = selfAssessmentEnds(a);
  const start = (mode: "voice" | "text") => runCapability(() => startAiAssessment(user, a.id, mode));
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <p className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">Part 2 of 2</p>
        <h1 className="mt-2 text-3xl font-bold text-navy">AI Capability Assessment</h1>
      </div>
      <CoachStage name={AI_ASSESSOR.name} role={AI_ASSESSOR.role} presence="ready" />
      <section className="space-y-3 rounded-2xl border border-border-slate bg-white p-6 text-sm text-slate-600">
        <p>
          {AI_ASSESSOR.name} will ask you three questions about each of your {a.ai!.skills.length} skills: a scenario, a real example from your work and a
          stretch question. It takes about {a.ai!.skills.length * 3} minutes
          {ends ? `, and closes at the end of ${formatDay(ends)}` : ""}. Your answers save as you go.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Answer by speaking or typing. You can switch at any time, and typing is always available.</li>
          <li>Only what you say about your work is scored, against your role&apos;s level descriptions. Your accent, voice and way of speaking are not.</li>
          <li>
            The AI recommends a level for each skill. The HRBP checks every recommendation, and {a.reviewer.name} makes the final decision with your
            self-assessment and evidence.
          </li>
          <li>The purpose is development. Results are not used alone to decide pay, promotion, discipline or dismissal.</li>
        </ul>
      </section>
      <div className="flex flex-wrap gap-3">
        <Button type="button" onClick={() => start("voice")}>
          <MicIcon aria-hidden />
          Start with voice
        </Button>
        <Button type="button" variant="secondary" onClick={() => start("text")}>
          <KeyboardIcon aria-hidden />
          Start by typing
        </Button>
      </div>
    </div>
  );
}

function Session({ user, assessment: a, routeId }: { user: MockUser; assessment: CapabilityAssessment; routeId: string }) {
  const ai = a.ai!;
  const steps = ai.skills.flatMap((skill, s) => skill.questions.map((question, q) => ({ s, q, skill, question })));
  const [index, setIndex] = useState(() => {
    const firstBlank = steps.findIndex((st) => !st.skill.answers[st.q]?.trim());
    return firstBlank === -1 ? steps.length : firstBlank;
  });
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const speech = useCoachSpeech();
  const spokenFor = useRef<string | null>(null);
  const reviewing = index >= steps.length;
  const step = steps[Math.min(index, steps.length - 1)]!;
  const key = (s: number, q: number) => `${s}-${q}`;
  const answerOf = (s: number, q: number) => drafts[key(s, q)] ?? ai.skills[s]!.answers[q] ?? "";
  const answer = answerOf(step.s, step.q);

  const save = (s: number, q: number) => {
    const value = drafts[key(s, q)];
    if (value === undefined || value === ai.skills[s]!.answers[q]) return true;
    return runCapability(() => saveAiAnswer(user, a.id, ai.skills[s]!.skillId, q, value));
  };
  const setAnswer = (value: string) =>
    setDrafts((d) => ({
      ...d,
      [key(step.s, step.q)]: value.slice(0, MAX_AI_ANSWER),
    }));
  const mic = useSpeechInput((spoken) => setAnswer(`${answer} ${spoken}`.trim()));

  // Each question is read aloud once when voice is on.
  useEffect(() => {
    if (reviewing || !speech.enabled || spokenFor.current === step.question) return;
    spokenFor.current = step.question;
    speech.speak(step.question);
  }, [reviewing, speech, step.question]);

  const go = (to: number) => {
    speech.stop();
    if (mic.listening) mic.stop();
    if (!reviewing && !save(step.s, step.q)) return;
    setIndex(to);
  };

  const presence: CoachPresence = mic.listening ? "listening" : speech.speaking ? "speaking" : "ready";
  const unanswered = ai.skills.filter((skill, s) => !skill.questions.some((_, q) => answerOf(s, q).trim()));

  if (reviewing) {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <h1 className="text-3xl font-bold text-navy">Check your answers</h1>
        <ul className="space-y-3">
          {ai.skills.map((skill, s) => {
            const answered = skill.questions.filter((_, q) => answerOf(s, q).trim()).length;
            const first = steps.findIndex((st) => st.s === s);
            return (
              <li key={skill.skillId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-slate bg-white p-4">
                <span>
                  <span className="block font-bold text-navy">{skill.name}</span>
                  <span className={cn("text-xs", answered ? "text-slate-500" : "text-red-600")}>
                    {answered} of {skill.questions.length} questions answered
                  </span>
                </span>
                <Button type="button" size="sm" variant="secondary" onClick={() => setIndex(first)} aria-label={`Change answers for ${skill.name}`}>
                  Change
                </Button>
              </li>
            );
          })}
        </ul>
        <p className="text-sm text-slate-500">Answer at least one question for every skill. You can submit once; your answers cannot be changed afterwards.</p>
        <div className="flex flex-wrap gap-3">
          <Button type="button" disabled={unanswered.length > 0} onClick={() => runCapability(() => submitAiAssessment(user, a.id), "AI assessment submitted")}>
            Submit AI assessment
          </Button>
          <Link href={`/me/assessments/${routeId}/results`} className={cn(buttonVariants({ variant: "ghost" }))}>
            Save and finish later
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <CoachStage name={AI_ASSESSOR.name} role={`${AI_ASSESSOR.role} · ${step.skill.name}`} presence={presence} voice={speech} />
      <div>
        <p className="text-xs font-semibold text-slate-500">
          Skill {step.s + 1} of {ai.skills.length} · Question {step.q + 1} of {step.skill.questions.length}
        </p>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
          <div className="h-full bg-green-lime" style={{ width: `${((index + 1) / steps.length) * 100}%` }} />
        </div>
      </div>
      <section aria-label={`${step.skill.name}, question ${step.q + 1}`} className="space-y-3 rounded-2xl border border-border-slate bg-white p-6">
        <p className="text-base font-semibold text-navy">{step.question}</p>
        {speech.enabled ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => speech.speak(step.question)}>
            <RotateCcwIcon aria-hidden />
            Repeat question
          </Button>
        ) : null}
        <label className="block text-xs font-bold text-navy">
          Your answer
          <Textarea className="mt-1 font-normal" rows={6} value={answer} onChange={(e) => setAnswer(e.target.value)} onBlur={() => save(step.s, step.q)} />
        </label>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {mic.supported ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-pressed={mic.listening}
              onClick={() => {
                speech.stop();
                if (mic.listening) mic.stop();
                else mic.start();
              }}
            >
              {mic.listening ? <MicOffIcon aria-hidden /> : <MicIcon aria-hidden />}
              {mic.listening ? "Stop speaking" : "Speak your answer"}
            </Button>
          ) : (
            <span className="text-xs text-slate-500">Type your answer.</span>
          )}
          <div className="flex gap-2">
            {index > 0 ? (
              <Button type="button" variant="secondary" onClick={() => go(index - 1)}>
                Back
              </Button>
            ) : null}
            <Button type="button" onClick={() => go(index + 1)}>
              {index === steps.length - 1 ? "Review answers" : answer.trim() ? "Next" : "Skip"}
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
