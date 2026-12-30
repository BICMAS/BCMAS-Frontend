"use client";

import type { CoachingConversation, CoachingSummary, CoachingTurnResult, ConversationMode } from "@ai/contracts";
import { PhoneOffIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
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
import { COACHES, CoachAvatar } from "./coach-avatar";
import { CoachPicker, useCoachPreference } from "./coach-choice";
import type { CoachPresence } from "./coach-stage";
import { useCoachSpeech } from "./coach-voice";
import { useVideoCoach } from "./use-video-coach";
import { VideoMinutes } from "./video-minutes";

export function ConversationView({ conversationId }: { conversationId: string }) {
  const conversation = useAiQuery((c) => c.getConversation(conversationId), [conversationId]);
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <AiDataRegion {...conversation} onRetry={conversation.reload}>
        {(data) => <ConversationPanel initial={data} onChange={conversation.setData} />}
      </AiDataRegion>
    </div>
  );
}

function ConversationPanel({
  initial,
  onChange,
}: {
  initial: CoachingConversation;
  onChange: (c: CoachingConversation) => void;
}) {
  const [streaming, setStreaming] = useState<string | null>(null);
  const [lastTurn, setLastTurn] = useState<CoachingTurnResult | null>(null);
  const summary = useAiQuery((c) => c.getConversationSummary(initial.conversation_id), [initial.conversation_id], {
    enabled: initial.has_summary,
  });
  const send = useAiAction((c, text: string) =>
    c.sendConversationMessage(initial.conversation_id, text, newClientId(), (delta) =>
      setStreaming((current) => (current ?? "") + delta),
    ),
  );
  const end = useAiAction((c) => c.endConversation(initial.conversation_id));
  const restart = useAiAction((c) =>
    c.startConversation({
      mode: initial.mode as ConversationMode,
      topic: initial.topic,
      focus_skill_ids: initial.focus_skills.map((t) => t.skill_id),
      use_memory: initial.use_memory,
    }),
  );
  const modeInfo = useAiQuery((c) => c.listModes(), []).data?.find((m) => m.mode === initial.mode);
  const router = useRouter();
  const ended = initial.status === "ended";
  const preference = useCoachPreference();
  // Sara in a woman's voice, Jordan in a man's, where the browser has both.
  const speech = useCoachSpeech({ gender: preference.coach });
  const [listening, setListening] = useState(false);
  const video = useVideoCoach("coach", undefined, preference.coach);
  const coach = COACHES[preference.coach];
  // With a single video face set up, it is the female coach's, so only she can appear on video.
  const hasVideo = video.available && (video.coachChoice || preference.coach === "female");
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
      if (on) stopTalking(); // the coach stops talking when the employee starts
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
    void say(result.assistant_message.text);
    setLastTurn(result);
    onChange({
      ...initial,
      messages: [...initial.messages, result.user_message, result.assistant_message],
      turn_count: initial.turn_count + 1,
      stage: result.coaching.stage,
      status: result.conversation_status,
    });
    return true;
  }

  /** A new conversation of the same type and topic; this one stays unfinished. */
  async function onRestart() {
    const next = await restart.run();
    if (!next) return;
    stopTalking();
    stopVideo();
    router.push(`/ai/coaching/conversations/${next.conversation_id}`);
  }

  async function onEnd() {
    const result = await end.run();
    if (result) {
      stopVideo();
      summary.setData(result);
      onChange({ ...initial, status: "ended", has_summary: true });
    }
  }

  return (
    <CallRoom
      header={
        <CallHeader
          title={initial.topic ?? `${initial.mode.replace(/_/g, " ")} coaching`}
          subtitle={`Coaching conversation with ${coach.name}. Your conversation is private to you.`}
          startedAt={initial.created_at}
          endedAt={initial.ended_at}
          status={initial.status}
        />
      }
      stage={
        !ended ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <CoachTile
                name={coach.name}
                role={coach.role}
                badge="AI coach"
                imageUrl={coach.imageUrl}
                presence={presence}
                mouth={speech.mouth}
                videoStatus={hasVideo ? video.status : null}
                videoRef={video.videoRef}
                audioRef={video.audioRef}
              />
              <SelfTile />
            </div>
            <CallControls name={coach.name} video={hasVideo ? video : null} voice={speech}>
              {/* Counted again after each session. */}
              {hasVideo ? <VideoMinutes key={`${video.status}-${video.usageVersion}`} provider={video.provider} /> : null}
            </CallControls>
          </>
        ) : null
      }
      sidebar={
        <>
          <PersonaCard name={coach.name} role={coach.role} badge="AI coach" imageUrl={coach.imageUrl} />
          {/* Not during a video session: its face and voice are fixed until it stops. */}
          {!ended && video.status === "off" ? (
            <div className="rounded-2xl border border-border-slate bg-white p-4 shadow-sm">
              <CoachPicker coach={preference.coach} onChoose={preference.choose} />
            </div>
          ) : null}
          {modeInfo ? (
            <SidePanelSection title={modeInfo.title}>
              <p>{modeInfo.description}</p>
              <p className="mt-2 text-[10px] font-bold tracking-wider text-slate-400 uppercase">{modeInfo.method}</p>
            </SidePanelSection>
          ) : null}
          {initial.focus_skills.length ? (
            <SidePanelSection title="Focus skills">
              <ul className="flex flex-wrap gap-2">
                {initial.focus_skills.map((t) => (
                  <li key={t.skill_id} className="rounded-full bg-slate-100 px-3 py-1 text-xs">
                    {t.skill_name}
                  </li>
                ))}
              </ul>
            </SidePanelSection>
          ) : null}
          {!ended ? (
            <div className="space-y-2">
              <RestartButton what="conversation" pending={restart.pending} onRestart={() => void onRestart()} />
              <Button
                type="button"
                variant="destructive"
                className="w-full"
                disabled={end.pending || initial.messages.length < 2}
                onClick={onEnd}
              >
                <PhoneOffIcon aria-hidden />
                {end.pending ? "Summarising…" : "End & summarise"}
              </Button>
              <AiInlineError error={restart.error} />
            </div>
          ) : null}
        </>
      }
    >
      <TranscriptCard live={!ended}>
        <ChatThread
          messages={initial.messages}
          streaming={streaming}
          assistantLabel={coach.name}
          assistantAvatar={<CoachAvatar name={coach.name} imageUrl={coach.imageUrl} size={32} />}
          onListen={speech.supported || videoOn ? (text) => void say(text, true) : undefined}
          className="max-h-96 min-h-40"
        />
        {lastTurn && !ended ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>Stage: {lastTurn.coaching.stage.replace(/_/g, " ")}</span>
            <span>· {lastTurn.turns_remaining} turns left</span>
            {lastTurn.suggested_actions.map((a) => (
              <Link key={a.label} href={a.type === "open_scenario" ? "/ai/coaching" : "/ai/plans"} className="font-bold text-navy hover:underline">
                {a.label}
              </Link>
            ))}
          </div>
        ) : null}
        <AiInlineError error={send.error ?? end.error} />
        {!ended ? <ChatComposer onSend={onSend} disabled={send.pending} voiceInput onListeningChange={onListeningChange} /> : null}
      </TranscriptCard>
      {ended ? (
        <AiDataRegion {...summary} onRetry={summary.reload}>
          {(s) => <SummaryCard summary={s} />}
        </AiDataRegion>
      ) : null}
    </CallRoom>
  );
}

export function SummaryCard({ summary }: { summary: CoachingSummary }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-navy">Session summary</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-navy">{summary.summary}</p>
        {summary.key_themes.length ? (
          <div>
            <h4 className="font-bold text-navy">Key themes</h4>
            <ul className="mt-1 list-disc pl-5 text-slate-600">
              {summary.key_themes.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {summary.agreed_actions.length ? (
          <div>
            <h4 className="font-bold text-navy">Agreed actions</h4>
            <ul className="mt-1 space-y-1 text-slate-600">
              {summary.agreed_actions.map((a) => (
                <li key={a.action}>
                  <span className="font-semibold text-navy">{a.action}</span> · {a.timeframe} · {a.success_measure}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {summary.learning_recommendations.length ? (
          <div>
            <h4 className="font-bold text-navy">Suggested learning</h4>
            <ul className="mt-1 space-y-1 text-slate-600">
              {summary.learning_recommendations.map((l) => (
                <li key={l.catalogue_item_id}>
                  {l.title} — {l.reason}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <Link href="/ai/plans" className={buttonVariants({ size: "sm", variant: "secondary" })}>
          Turn this into a development plan
        </Link>
        <AiDisclaimer>{summary.disclaimer}</AiDisclaimer>
      </CardContent>
    </Card>
  );
}
