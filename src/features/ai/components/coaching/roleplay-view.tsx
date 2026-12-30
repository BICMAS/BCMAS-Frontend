"use client";

import type { CoachSession, SessionEvaluation } from "@ai/contracts";
import { PhoneOffIcon, TimerIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

import { newClientId } from "../../api";
import { useAiAction, useAiQuery } from "../../hooks/use-ai-query";
import { ChatComposer, ChatThread } from "../shared/chat";
import { AiDataRegion, AiDisclaimer, AiInlineError } from "../shared/ai-states";
import {
  CallControls,
  CallHeader,
  CallRoom,
  CoachTile,
  PersonaCard,
  RestartButton,
  SelfTile,
  SidePanelSection,
  TranscriptCard,
} from "./call-room";
import { COACHES, CoachAvatar, type CoachId } from "./coach-avatar";
import { CoachPicker, useCoachPreference } from "./coach-choice";
import type { CoachPresence } from "./coach-stage";
import { useCoachSpeech } from "./coach-voice";
import { useVideoCoach } from "./use-video-coach";
import { VideoMinutes } from "./video-minutes";

export function RoleplayView({ sessionId }: { sessionId: string }) {
  const session = useAiQuery((c) => c.getSession(sessionId), [sessionId]);
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <AiDataRegion {...session} onRetry={session.reload}>
        {(data) => <RoleplayPanel initial={data} onChange={session.setData} />}
      </AiDataRegion>
    </div>
  );
}

function RoleplayPanel({ initial, onChange }: { initial: CoachSession; onChange: (s: CoachSession) => void }) {
  const [streaming, setStreaming] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [suggestEnd, setSuggestEnd] = useState(false);
  const evaluation = useAiQuery((c) => c.getEvaluation(initial.session_id), [initial.session_id], {
    enabled: initial.evaluation_status === "ready",
  });
  const send = useAiAction((c, text: string) =>
    c.sendSessionMessage(initial.session_id, text, newClientId(), (delta) => setStreaming((cur) => (cur ?? "") + delta)),
  );
  const end = useAiAction((c) => c.endSession(initial.session_id));
  const restart = useAiAction((c) => c.startSession(initial.scenario_id));
  const scenario = useAiQuery((c) => c.listScenarios(), []).data?.find((x) => x.scenario_id === initial.scenario_id);
  const router = useRouter();
  const active = initial.status === "active";
  // On video the character takes one of the video coach's two faces, which the person picks: by default
  // the one already in the character's portrait, else the coach they chose in AI Coaching.
  const preference = useCoachPreference();
  const [chosenFace, setChosenFace] = useState<CoachId | null>(null);
  const ownFace = (Object.keys(COACHES) as CoachId[]).find((id) => COACHES[id].imageUrl === initial.persona.avatar_url);
  const wantedFace = chosenFace ?? ownFace ?? preference.coach;
  const video = useVideoCoach("coach", undefined, wantedFace);
  const hasVideo = video.available;
  // With a single video face set up, it is the female coach's.
  const face: CoachId = video.coachChoice ? wantedFace : "female";
  // Where there is video, the character is shown with that face throughout, so the picture matches the video.
  const portrait = hasVideo ? COACHES[face].imageUrl : initial.persona.avatar_url;
  const speech = useCoachSpeech({ pitch: 0.95, gender: hasVideo ? face : undefined });
  const [listening, setListening] = useState(false);
  const videoOn = video.status === "on";
  const { interrupt: interruptVideo, speak: speakOnVideo, stop: stopVideo } = video;
  const stopSpeech = speech.stop;
  const stopTalking = useCallback(() => {
    stopSpeech();
    interruptVideo();
  }, [stopSpeech, interruptVideo]);
  const onListeningChange = useCallback(
    (on: boolean) => {
      setListening(on);
      if (on) stopTalking();
    },
    [stopTalking],
  );
  const presence: CoachPresence = listening
    ? "listening"
    : send.pending && !streaming
      ? "thinking"
      : speech.speaking || video.speaking || (send.pending && streaming)
        ? "speaking"
        : "ready";

  /** On video when it is running; otherwise in the browser's voice. */
  async function say(text: string, always = false) {
    if (videoOn && (await speakOnVideo(text))) return;
    if (always || speech.enabled) speech.speak(text);
  }

  async function onSend(text: string) {
    stopTalking();
    setStreaming("");
    const result = await send.run(text);
    setStreaming(null);
    if (!result) return false;
    void say(result.coach_message.text);
    setRemaining(result.remaining_s);
    setSuggestEnd(result.suggest_end);
    onChange({ ...initial, messages: [...initial.messages, result.user_message, result.coach_message], status: result.session_status });
    return true;
  }

  /** A new session of the same scenario; this one stays unfinished. */
  async function onRestart() {
    const next = await restart.run();
    if (!next) return;
    stopTalking();
    stopVideo();
    router.push(`/ai/coaching/sessions/${next.session_id}`);
  }

  async function onEnd() {
    const result = await end.run();
    if (result) {
      stopVideo();
      evaluation.setData(result);
      onChange({ ...initial, status: "evaluated", evaluation_status: "ready" });
    }
  }

  return (
    <CallRoom
      header={
        <CallHeader
          title={initial.title}
          subtitle={`Role-play with ${initial.persona.name}, ${initial.persona.role}`}
          startedAt={initial.started_at}
          endedAt={initial.ended_at}
          status={initial.status}
        />
      }
      stage={
        active ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <CoachTile
                name={initial.persona.name}
                role={initial.persona.role}
                badge="AI persona"
                imageUrl={portrait}
                presence={presence}
                mouth={speech.mouth}
                videoStatus={hasVideo ? video.status : null}
                videoRef={video.videoRef}
                audioRef={video.audioRef}
              />
              <SelfTile />
            </div>
            <CallControls
              name={initial.persona.name}
              replies={`${initial.persona.name}'s replies are`}
              video={hasVideo ? video : null}
              voice={speech}
            >
              {/* Counted again after each session. */}
              {hasVideo ? <VideoMinutes key={`${video.status}-${video.usageVersion}`} provider={video.provider} /> : null}
            </CallControls>
          </>
        ) : null
      }
      sidebar={
        <>
          <PersonaCard name={initial.persona.name} role={initial.persona.role} badge="AI persona" imageUrl={portrait} />
          {/* Not during a video session: its face and voice are fixed until it stops. */}
          {hasVideo && video.coachChoice && active && video.status === "off" ? (
            <div className="space-y-1 rounded-2xl border border-border-slate bg-white p-4 shadow-sm">
              <CoachPicker
                coach={face}
                onChoose={setChosenFace}
                label={`${initial.persona.name}'s face on video`}
                optionLabel={(id) => (id === "female" ? "Female" : "Male")}
              />
              <p className="text-xs text-slate-500">They keep their name and role; only the face and voice change.</p>
            </div>
          ) : null}
          {scenario?.description ? <SidePanelSection title="Scenario">{scenario.description}</SidePanelSection> : null}
          {initial.target_skills.length || (remaining !== null && active) ? (
            <SidePanelSection title="You are practising">
              <ul className="flex flex-wrap gap-2">
                {initial.target_skills.map((t) => (
                  <li key={t.skill_id} className="rounded-full bg-slate-100 px-3 py-1 text-xs">
                    {t.skill_name} (level {t.target_level})
                  </li>
                ))}
              </ul>
              {remaining !== null && active ? (
                <p className="mt-2 flex items-center gap-1 text-xs text-slate-500">
                  <TimerIcon className="size-3.5" aria-hidden /> {Math.ceil(remaining / 60)} min left
                </p>
              ) : null}
            </SidePanelSection>
          ) : null}
          {active ? (
            <div className="space-y-2">
              <RestartButton what="role-play" pending={restart.pending} onRestart={() => void onRestart()} />
              <Button type="button" variant="destructive" className="w-full" disabled={end.pending} onClick={onEnd}>
                <PhoneOffIcon aria-hidden />
                {end.pending ? "Evaluating…" : "End & get feedback"}
              </Button>
              <AiInlineError error={restart.error} />
            </div>
          ) : null}
        </>
      }
    >
      <TranscriptCard live={active}>
        <ChatThread
          messages={initial.messages}
          streaming={streaming}
          assistantLabel={initial.persona.name}
          assistantAvatar={<CoachAvatar name={initial.persona.name} imageUrl={portrait} size={32} />}
          onListen={speech.supported || videoOn ? (text) => void say(text, true) : undefined}
          className="max-h-96 min-h-40"
        />
        {suggestEnd && active ? (
          <p className="rounded-lg bg-info-soft px-3 py-2 text-sm text-info-soft-foreground">
            The conversation has reached a natural end. End the session to get your feedback.
          </p>
        ) : null}
        <AiInlineError error={send.error ?? end.error} />
        {active ? (
          <ChatComposer onSend={onSend} disabled={send.pending} placeholder="Your response…" voiceInput onListeningChange={onListeningChange} />
        ) : null}
      </TranscriptCard>
      {!active ? (
        <AiDataRegion {...evaluation} onRetry={evaluation.reload}>
          {(e) => <EvaluationCard evaluation={e} />}
        </AiDataRegion>
      ) : null}
    </CallRoom>
  );
}

export function EvaluationCard({ evaluation }: { evaluation: SessionEvaluation }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between text-navy">
          Practice feedback
          <span className="text-2xl font-bold">{evaluation.overall_practice_score}%</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        <section>
          <h4 className="font-bold text-navy">Skills observed</h4>
          <ul className="mt-2 space-y-2">
            {evaluation.skill_observations.map((o) => (
              <li key={o.skill_id} className="rounded-lg border border-border-slate p-3">
                <p className="font-semibold text-navy">
                  {o.skill_name}: {o.observed_level === null ? "not enough evidence" : `practice level ${o.observed_level}`} (target{" "}
                  {o.target_level})
                </p>
                {o.evidence.map((q) => (
                  <blockquote key={q.message_id + q.quote} className="mt-1 border-l-2 border-green-lime pl-2 text-slate-600 italic">
                    “{q.quote}”
                  </blockquote>
                ))}
              </li>
            ))}
          </ul>
        </section>
        {evaluation.strengths.length ? (
          <section>
            <h4 className="font-bold text-navy">Strengths</h4>
            <ul className="mt-1 list-disc pl-5 text-slate-600">
              {evaluation.strengths.map((s) => (
                <li key={s.text}>{s.text}</li>
              ))}
            </ul>
          </section>
        ) : null}
        {evaluation.growth_areas.length ? (
          <section>
            <h4 className="font-bold text-navy">To work on</h4>
            <ul className="mt-1 space-y-1 text-slate-600">
              {evaluation.growth_areas.map((g) => (
                <li key={g.text}>
                  {g.text} <span className="text-navy">Tip: {g.tip}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {evaluation.next_steps.length ? (
          <section>
            <h4 className="font-bold text-navy">Next steps</h4>
            <ul className="mt-1 space-y-1 text-slate-600">
              {evaluation.next_steps.map((n) => (
                <li key={n.ref_id}>
                  {n.title} — {n.reason}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <AiDisclaimer>{evaluation.disclaimer}</AiDisclaimer>
      </CardContent>
    </Card>
  );
}
