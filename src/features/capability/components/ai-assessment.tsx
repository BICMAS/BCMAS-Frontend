"use client";

import Link from "next/link";
import { KeyboardIcon, MicIcon, MicOffIcon, RotateCcwIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { CoachStage, type CoachPresence } from "@/features/ai/components/coaching/coach-stage";
import { useSpeechInput } from "@/features/ai/components/coaching/coach-voice";
import { MicError } from "@/features/ai/components/coaching/mic-error";
import { useAvatarVoice } from "@/features/ai/components/coaching/use-avatar-voice";
import { VideoCoachPanel } from "@/features/ai/components/coaching/video-coach-panel";
import { cn } from "@/lib/utils";
import type { MockUser } from "@/types/user";

import { AI_AVATAR, MAX_ANSWER } from "../services/ai-assessor";
import {
  interviewClosed,
  myAssessment,
  recordInterviewEvent,
  saveClosingNote,
  saveInterviewAnswer,
  selfAssessmentEnds,
  startInterview,
  submitInterview,
} from "../services/capability";
import type { CapabilityAssessment } from "../types";
import { formatDay, runCapability, WithCapabilityUser } from "../use-capability";
import { NoAssessment } from "./self-assessment";

/** Step 2 of the employee's assessment: the structured interview with the AI Avatar. */
export function AvatarInterviewView({ assessmentId }: { assessmentId: string }) {
  return <WithCapabilityUser>{(user) => <Interview user={user} routeId={assessmentId} />}</WithCapabilityUser>;
}

function Card({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-3xl space-y-4 rounded-2xl border border-border-slate bg-white p-8">
      <h1 className="text-xl font-bold text-navy">{title}</h1>
      {children}
    </div>
  );
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

function Interview({ user, routeId }: { user: MockUser; routeId: string }) {
  const a = myAssessment(user);
  if (!a) return <NoAssessment />;
  const talk = a.interview;
  const progress = (
    <Link href={`/me/assessments/${routeId}/results`} className={cn(buttonVariants({ variant: "secondary" }))}>
      View progress
    </Link>
  );
  if (!talk) return <Card title="There is no AI interview in this cycle">{progress}</Card>;
  if (!a.submittedAt) {
    return (
      <Card title="Submit your self-assessment first">
        <p className="text-sm text-slate-500">The AI interview is step 2. It opens once your self-assessment is submitted.</p>
        <Link href={`/me/assessments/${routeId}/start`} className={cn(buttonVariants())}>
          Continue self-assessment
        </Link>
      </Card>
    );
  }
  if (talk.status === "submitted") {
    return (
      <Card title="You have finished the AI interview">
        <p className="text-sm text-slate-500">
          Next, you can add supporting evidence (step 3) until {a.reviewer.name} reviews your assessment. BCMS recommends a level for each skill from your
          answers and evidence; {a.reviewer.name} verifies it. You will see your results when they are released.
        </p>
        <Link href={`/me/assessments/${routeId}/results`} className={cn(buttonVariants())}>
          Add supporting evidence
        </Link>
      </Card>
    );
  }
  if (interviewClosed(a)) {
    return (
      <Card title="The AI interview has closed">
        <p className="text-sm text-slate-500">Ask {a.reviewer.name} or your HR Admin to reschedule or extend it.</p>
        {progress}
      </Card>
    );
  }
  return talk.status === "assigned" ? <Intro user={user} assessment={a} /> : <Session user={user} assessment={a} routeId={routeId} />;
}

function Intro({ user, assessment: a }: { user: MockUser; assessment: CapabilityAssessment }) {
  const talk = a.interview!;
  const [consent, setConsent] = useState(false);
  const mic = useSpeechInput(() => undefined);
  const ends = selfAssessmentEnds(a);
  const start = (mode: "voice" | "text") => runCapability(() => startInterview(user, a.id, { mode, consent }));
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <p className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">Step 2 of 3</p>
        <h1 className="mt-2 text-3xl font-bold text-navy">AI Avatar interview</h1>
      </div>
      <CoachStage name={AI_AVATAR.name} role={AI_AVATAR.role} presence="ready" />
      <section className="space-y-3 rounded-2xl border border-border-slate bg-white p-6 text-sm text-slate-600" aria-label="How the interview works">
        <p>
          A structured conversation of about <strong>{talk.plannedMinutes} minutes</strong> about the {a.items.length} skills in your {a.roleTitle} profile
          {ends ? `. It closes at the end of ${formatDay(ends)}` : ""}. You do not have to use all the time, and your answers save as you go, so you can stop and
          resume.
        </p>
        <ol className="list-decimal space-y-1 pl-5">
          <li>Welcome: what the interview is for and how to answer.</li>
          <li>Main questions: one about real work for each skill.</li>
          <li>Follow-ups: {AI_AVATAR.name} may ask more about your actions, decisions and results.</li>
          <li>Wrap-up: add anything you want to clarify.</li>
        </ol>
        <ul className="list-disc space-y-1 pl-5">
          <li>Answer by speaking or typing. Typing is always available.</li>
          <li>Only what you say about your work is assessed. Your accent, appearance, voice and expressions are not.</li>
          <li>
            BCMS uses your answers, your self-assessment and your evidence to recommend a level for each skill. {a.reviewer.name} reviews it and verifies your
            level. The AI never verifies capability.
          </li>
          <li>Your answers are stored with your assessment and seen only by {a.reviewer.name}, HR and your HR Admin.</li>
          <li>The purpose is development. Results are not used alone to decide pay, promotion, discipline or dismissal.</li>
        </ul>
        <label className="flex items-start gap-2 font-semibold text-navy">
          <input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} />I understand how the AI interview works and
          how my answers are used, and I agree to take part.
        </label>
      </section>
      <div className="flex flex-wrap items-center gap-3">
        {mic.supported ? (
          <Button type="button" disabled={!consent} onClick={() => start("voice")}>
            <MicIcon aria-hidden />
            Start with voice
          </Button>
        ) : null}
        <Button type="button" variant={mic.supported ? "secondary" : "default"} disabled={!consent} onClick={() => start("text")}>
          <KeyboardIcon aria-hidden />
          Start by typing
        </Button>
        {mic.supported ? null : <span className="text-xs text-slate-500">Voice is not available in this browser, so you can type your answers.</span>}
      </div>
    </div>
  );
}

function Session({ user, assessment: a, routeId }: { user: MockUser; assessment: CapabilityAssessment; routeId: string }) {
  const talk = a.interview!;
  const turns = talk.turns;
  const names = new Map(a.items.map((i, n) => [i.skillId, { name: i.name, n }]));
  const [index, setIndex] = useState(() => {
    const first = turns.findIndex((t) => !t.answer.trim());
    return first === -1 ? turns.length : first;
  });
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [note, setNote] = useState(talk.closingNote);
  const [elapsed, setElapsed] = useState(talk.elapsedSeconds);
  const elapsedRef = useRef(elapsed);
  const voice = useAvatarVoice("interviewer", talk.plannedMinutes);
  const { speech, video, videoOn } = voice;
  const stopVideo = video.stop;
  const spokenFor = useRef<string | null>(null);
  const planned = talk.plannedMinutes * 60;
  const timeUp = elapsed >= planned;
  const wrapUp = index >= turns.length;
  const turn = turns[Math.min(index, turns.length - 1)]!;
  const key = (t: (typeof turns)[number]) => `${t.skillId}-${t.kind}`;
  const answerOf = (t: (typeof turns)[number]) => drafts[key(t)] ?? t.answer;
  const answer = answerOf(turn);

  // Session clock: counts time in the session, resumes where it stopped.
  useEffect(() => {
    const timer = window.setInterval(() => {
      elapsedRef.current += 1;
      setElapsed(elapsedRef.current);
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (timeUp) runCapability(() => recordInterviewEvent(user, a.id, "time_up", `Planned ${talk.plannedMinutes} minutes used`, elapsedRef.current));
  }, [timeUp, user, a.id, talk.plannedMinutes]);

  const save = (i: number) => {
    const t = turns[i];
    if (!t) return true;
    const value = drafts[key(t)];
    if (value === undefined || value === t.answer) return true;
    return runCapability(() => saveInterviewAnswer(user, a.id, i, value, elapsedRef.current));
  };
  const setAnswer = (value: string) => setDrafts((d) => ({ ...d, [key(turn)]: value.slice(0, MAX_ANSWER) }));
  const mic = useSpeechInput((spoken) => setAnswer(`${answer} ${spoken}`.trim()));

  // A voice session in a browser without speech recognition falls back to typing; record it once.
  const reported = useRef(false);
  useEffect(() => {
    if (talk.mode === "voice" && !mic.supported && !reported.current) {
      reported.current = true;
      runCapability(() => recordInterviewEvent(user, a.id, "voice_unavailable", "Speech recognition not supported; answering by typing"));
    }
  }, [talk.mode, mic.supported, user, a.id]);

  // Each question is read aloud once when voice is on, and again on video when the video interviewer starts.
  useEffect(() => {
    const heard = `${turn.question}|${videoOn ? "video" : "voice"}`;
    if (wrapUp || !voice.canSpeak || spokenFor.current === heard) return;
    spokenFor.current = heard;
    void voice.say(turn.question);
  }, [wrapUp, voice, videoOn, turn.question]);

  // The video interviewer is for the questions; it ends at the wrap-up so it stops using minutes.
  useEffect(() => {
    if (wrapUp) stopVideo();
  }, [wrapUp, stopVideo]);

  const go = (to: number) => {
    voice.stop();
    if (mic.listening) mic.stop();
    if (!wrapUp && !save(index)) return;
    setIndex(to);
  };

  const presence: CoachPresence = mic.listening ? "listening" : voice.speaking ? "speaking" : "ready";
  const unanswered = a.items.filter((i) => !turns.some((t) => t.skillId === i.skillId && t.kind === "core" && answerOf(t).trim()));
  const timer = (
    <p className={cn("text-xs font-semibold", timeUp ? "text-warning-soft-foreground" : "text-slate-500")} aria-live="polite">
      {clock(elapsed)} of {talk.plannedMinutes}:00{timeUp ? " · time is up: finish the main questions you have left, then wrap up" : ""}
    </p>
  );

  if (wrapUp) {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <CoachStage name={AI_AVATAR.name} role={`${AI_AVATAR.role} · wrap-up`} presence="ready" />
        {timer}
        <h1 className="text-3xl font-bold text-navy">Wrap-up</h1>
        <ul className="space-y-3">
          {a.items.map((item) => {
            const mine = turns.map((t, i) => ({ t, i })).filter(({ t }) => t.skillId === item.skillId);
            const answered = mine.filter(({ t }) => answerOf(t).trim()).length;
            const core = mine.find(({ t }) => t.kind === "core")!;
            return (
              <li key={item.skillId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-slate bg-white p-4">
                <span>
                  <span className="block font-bold text-navy">{item.name}</span>
                  <span className={cn("text-xs", answerOf(core.t).trim() ? "text-slate-500" : "text-red-600")}>
                    {answered} of {mine.length} questions answered
                  </span>
                </span>
                <Button type="button" size="sm" variant="secondary" onClick={() => setIndex(core.i)} aria-label={`Change answers for ${item.name}`}>
                  Change
                </Button>
              </li>
            );
          })}
        </ul>
        <label className="block text-xs font-bold text-navy">
          Anything you want to add or clarify? (optional)
          <Textarea
            className="mt-1 font-normal"
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onBlur={() => note !== talk.closingNote && runCapability(() => saveClosingNote(user, a.id, note))}
          />
        </label>
        <p className="text-sm text-slate-500">
          Answer the main question for every skill. You can submit once. Then you can add supporting evidence until {a.reviewer.name} reviews your assessment.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button
            type="button"
            disabled={unanswered.length > 0}
            onClick={() => {
              if (note !== talk.closingNote && !runCapability(() => saveClosingNote(user, a.id, note))) return;
              runCapability(() => submitInterview(user, a.id, elapsedRef.current), "AI interview submitted");
            }}
          >
            Submit interview
          </Button>
          <Link href={`/me/assessments/${routeId}/results`} className={cn(buttonVariants({ variant: "ghost" }))}>
            Save and finish later
          </Link>
        </div>
      </div>
    );
  }

  const skill = names.get(turn.skillId)!;
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <CoachStage name={AI_AVATAR.name} role={`${AI_AVATAR.role} · ${skill.name}`} presence={presence} voice={speech} />
      {video.available ? (
        <VideoCoachPanel
          name={AI_AVATAR.name}
          label="video interviewer"
          spoken="The interview questions are"
          echoes={false}
          voice={video.voice}
          provider={video.provider}
          status={video.status}
          error={video.error}
          videoRef={video.videoRef}
          audioRef={video.audioRef}
          start={video.start}
          stop={video.stop}
        />
      ) : null}
      <div>
        <div className="flex flex-wrap justify-between gap-2">
          <p className="text-xs font-semibold text-slate-500">
            Skill {skill.n + 1} of {a.items.length} · {turn.kind === "core" ? "Main question" : "Follow-up"}
          </p>
          {timer}
        </div>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
          <div className="h-full bg-green-lime" style={{ width: `${Math.min(100, (elapsed / planned) * 100)}%` }} />
        </div>
      </div>
      <section aria-label={`${skill.name}, ${turn.kind === "core" ? "main question" : "follow-up"}`} className="space-y-3 rounded-2xl border border-border-slate bg-white p-6">
        <p className="text-base font-semibold text-navy">{turn.question}</p>
        {voice.canSpeak ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => void voice.say(turn.question)}>
            <RotateCcwIcon aria-hidden />
            Repeat question
          </Button>
        ) : null}
        <label className="block text-xs font-bold text-navy">
          Your answer
          <Textarea className="mt-1 font-normal" rows={6} value={answer} onChange={(e) => setAnswer(e.target.value)} onBlur={() => save(index)} />
        </label>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {mic.supported ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-pressed={mic.listening}
              onClick={() => {
                voice.stop();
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
              {index === turns.length - 1 ? "Wrap up" : answer.trim() ? "Next" : "Skip"}
            </Button>
          </div>
        </div>
        <MicError error={mic.error} />
      </section>
    </div>
  );
}
