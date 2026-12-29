"use client";

import {
  CameraIcon,
  CameraOffIcon,
  ChevronLeftIcon,
  MessageSquareTextIcon,
  RotateCcwIcon,
  SparklesIcon,
  TimerIcon,
  UserRoundIcon,
  VideoIcon,
  VideoOffIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CAMERA_HELP, useCamera } from "@/features/recruitment/use-camera";
import { cn } from "@/lib/utils";
import { useSessionStore } from "@/stores/session-store";

import { StatusBadge } from "../shared/ai-states";
import { PROVIDER_LABEL } from "./avatar-drivers";
import { CoachAvatar } from "./coach-avatar";
import type { CoachPresence } from "./coach-stage";
import type { Viseme } from "./coach-voice";
import type { VideoCoach } from "./use-video-coach";

const PRESENCE_LABEL: Record<CoachPresence, string> = {
  ready: "Ready when you are",
  thinking: "Thinking…",
  speaking: "Speaking",
  listening: "Listening to you…",
};

/**
 * The page of a coaching conversation or a role-play, laid out like a video call: the header, the
 * coach and the person side by side with the transcript below, and a side panel with the details
 * and the actions.
 */
export function CallRoom({
  header,
  stage,
  children,
  sidebar,
}: {
  header: ReactNode;
  /** The two tiles and their controls, while the session runs. */
  stage?: ReactNode;
  /** The transcript, reply box, and the summary or feedback once it has ended. */
  children: ReactNode;
  sidebar: ReactNode;
}) {
  return (
    <div className="space-y-4">
      {header}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-4">
          {stage}
          {children}
        </div>
        <aside
          aria-label="Session details"
          className="space-y-4 lg:sticky lg:top-0 lg:self-start"
        >
          {sidebar}
        </aside>
      </div>
    </div>
  );
}

/** Title, what it is, the time in the session and its status. */
export function CallHeader({
  title,
  subtitle,
  startedAt,
  endedAt,
  status,
}: {
  title: string;
  subtitle: string;
  startedAt: string;
  endedAt: string | null;
  status: string;
}) {
  return (
    <header className="flex flex-wrap items-center gap-3 rounded-2xl border border-border-slate bg-white p-4 shadow-sm">
      <Link
        href="/ai/coaching"
        aria-label="Back to AI Coaching"
        className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-navy"
      >
        <ChevronLeftIcon className="size-5" aria-hidden />
      </Link>
      <span
        aria-hidden
        className="grid size-11 shrink-0 place-items-center rounded-xl bg-navy text-green-lime"
      >
        <SparklesIcon className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-lg font-bold text-navy">{title}</h1>
        <p className="text-xs text-slate-500">{subtitle}</p>
      </div>
      <CallTimer startedAt={startedAt} endedAt={endedAt} />
      <StatusBadge status={status} />
    </header>
  );
}

function clock(seconds: number) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const mm = String(m).padStart(h ? 2 : 1, "0");
  return `${h ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}

/** Time since the session started; stops when it ends. Hidden for one left open over hours. */
function CallTimer({
  startedAt,
  endedAt,
}: {
  startedAt: string;
  endedAt: string | null;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (endedAt) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [endedAt]);
  const start = Date.parse(startedAt);
  const end = endedAt ? Date.parse(endedAt) : now;
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  const seconds = Math.max(0, Math.floor((end - start) / 1000));
  if (seconds > 12 * 3600) return null;
  return (
    <span
      role="timer"
      aria-label="Time in session"
      className="inline-flex items-center gap-1.5 rounded-full bg-navy px-3 py-1 text-xs font-bold text-white tabular-nums"
    >
      <TimerIcon className="size-3.5" aria-hidden />
      {clock(seconds)}
    </span>
  );
}

/**
 * The coach (or role-play character): their video while it runs, otherwise their portrait, with
 * what they are doing now.
 */
export function CoachTile({
  name,
  role,
  badge,
  imageUrl,
  presence,
  mouth = null,
  videoStatus = null,
  videoRef,
  audioRef,
}: {
  name: string;
  role: string;
  /** What they are, on the tile, e.g. "AI coach". */
  badge: string;
  imageUrl: string | null;
  presence: CoachPresence;
  mouth?: Viseme | null;
  /** The video coach's state, when it is offered here (null when it is not). */
  videoStatus?: VideoCoach["status"] | null;
  videoRef?: VideoCoach["videoRef"];
  audioRef?: VideoCoach["audioRef"];
}) {
  const speaking = presence === "speaking";
  const showVideo = videoStatus === "on";
  return (
    <section
      aria-label={`${name}, ${role}`}
      className={cn(
        "relative aspect-4/3 overflow-hidden rounded-2xl bg-slate-100 shadow-sm ring-2 transition-shadow",
        speaking ? "ring-green-lime" : "ring-transparent",
      )}
    >
      {videoStatus && videoRef && audioRef ? (
        <>
          {/* Always in the page: the connection needs the elements before the first picture. */}
          <video
            ref={videoRef}
            autoPlay
            playsInline
            aria-label={`${name}, video coach`}
            className={cn(
              "absolute inset-0 size-full object-cover",
              !showVideo && "invisible",
            )}
          />
          <audio ref={audioRef} autoPlay className="hidden" />
        </>
      ) : null}
      {showVideo ? null : imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageUrl}
          alt={`${name}'s portrait`}
          className="absolute inset-0 size-full object-cover"
        />
      ) : (
        <div className="absolute inset-0 grid place-items-center bg-linear-to-br from-slate-100 to-slate-200">
          <CoachAvatar
            name={name}
            speaking={speaking}
            mouth={mouth}
            size={160}
          />
        </div>
      )}
      {videoStatus === "connecting" ? (
        <div className="absolute inset-0 grid place-items-center bg-navy/40 text-sm font-semibold text-white">
          Connecting video…
        </div>
      ) : null}
      <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-navy shadow-sm">
        <span aria-hidden className="size-1.5 rounded-full bg-navy" />
        {badge}
      </span>
      <p
        aria-live="polite"
        className="absolute bottom-3 left-3 inline-flex items-center gap-2 rounded-full bg-navy/80 px-3 py-1 text-xs font-semibold text-white"
      >
        <span
          aria-hidden
          className={cn(
            "size-2 rounded-full",
            presence === "ready"
              ? "bg-white/50"
              : "bg-green-lime motion-safe:animate-pulse",
          )}
        />
        {PRESENCE_LABEL[presence]}
      </p>
    </section>
  );
}

function initials(name: string | undefined) {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  return parts.length
    ? parts
        .slice(0, 2)
        .map((p) => p[0]!.toUpperCase())
        .join("")
    : "You";
}

/** The person's own camera, only when they turn it on, and only on their screen. */
export function SelfTile() {
  const name = useSessionStore((s) => s.user?.name);
  const camera = useCamera(() => {});
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = camera.stream;
  }, [camera.stream]);
  const help = CAMERA_HELP[camera.status];
  const busy = camera.status === "starting";
  return (
    <section
      aria-label="Your camera"
      className="relative aspect-4/3 overflow-hidden rounded-2xl bg-slate-100 shadow-sm"
    >
      {/* Mirrored, like a mirror; muted, and never sent or recorded. */}
      <video
        ref={ref}
        autoPlay
        playsInline
        muted
        aria-label="Your camera, shown only on your screen"
        className={cn(
          "absolute inset-0 size-full -scale-x-100 object-cover",
          !camera.on && "invisible",
        )}
      />
      {camera.on ? null : (
        <div className="absolute inset-0 grid place-items-center bg-linear-to-br from-slate-100 to-slate-200">
          <span
            aria-hidden
            className="grid size-24 place-items-center rounded-full bg-navy text-2xl font-bold text-white"
          >
            {initials(name)}
          </span>
        </div>
      )}
      <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-navy px-3 py-1 text-xs font-semibold text-white shadow-sm">
        <VideoIcon className="size-3.5" aria-hidden />
        You
      </span>
      <div className="absolute right-3 bottom-3 left-3 flex flex-col items-start gap-2">
        {help ? (
          <p
            role="alert"
            className="rounded-lg bg-white/95 px-3 py-2 text-xs text-red-600 shadow-sm"
          >
            {help}
          </p>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => (camera.on ? camera.stop() : void camera.start())}
        >
          {camera.on ? (
            <CameraOffIcon aria-hidden />
          ) : (
            <CameraIcon aria-hidden />
          )}
          {busy
            ? "Starting camera…"
            : camera.on
              ? "Turn off camera"
              : "Turn on camera"}
        </Button>
      </div>
    </section>
  );
}

/** Starts and stops the video coach, says what it shares, and switches the browser voice. */
export function CallControls({
  name,
  replies = "The AI coach's replies are",
  video,
  voice,
  children,
}: {
  name: string;
  /** Whose words are spoken, as the start of a sentence, e.g. "Dana's replies are". */
  replies?: string;
  /** The video coach, when it is offered here. */
  video?: Pick<
    VideoCoach,
    "voice" | "provider" | "status" | "error" | "start" | "stop"
  > | null;
  /** The browser's own voice for the coach (when there is no video). */
  voice?: {
    supported: boolean;
    enabled: boolean;
    setEnabled: (on: boolean) => void;
  };
  /** E.g. the video minutes left. */
  children?: ReactNode;
}) {
  const videoOff = !video || video.status === "off";
  return (
    <section aria-label={video ? "Video coach" : "Voice"} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {video ? (
          <Button
            type="button"
            size="sm"
            variant={video.status === "on" ? "secondary" : "default"}
            onClick={() =>
              video.status === "off" ? void video.start() : video.stop()
            }
          >
            {video.status === "off" ? (
              <VideoIcon aria-hidden />
            ) : (
              <VideoOffIcon aria-hidden />
            )}
            {video.status === "off"
              ? "Start video coach"
              : video.status === "connecting"
                ? "Cancel"
                : "Stop video coach"}
          </Button>
        ) : null}
        {voice?.supported && videoOff ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-pressed={voice.enabled}
            onClick={() => voice.setEnabled(!voice.enabled)}
          >
            {voice.enabled ? (
              <Volume2Icon aria-hidden />
            ) : (
              <VolumeXIcon aria-hidden />
            )}
            {voice.enabled ? "Voice on" : "Voice off"}
          </Button>
        ) : null}
        {video ? (
          <span aria-live="polite" className="text-xs text-slate-500">
            {video.status === "connecting"
              ? "Connecting…"
              : (video.error ?? "")}
          </span>
        ) : null}
      </div>
      {video && videoOff ? (
        <p className="text-xs leading-relaxed text-slate-500">
          See and hear {name} on video (trial). {replies} sent to {video.voice ?? "a voice service"} to make the voice, and that
          audio to{" "}
          {video.provider ? PROVIDER_LABEL[video.provider] : "a video service"}{" "}
          to make the video. A reply can repeat things you said. Your own
          messages, answers and camera are not sent to them.
        </p>
      ) : null}
      <p className="text-xs text-slate-500">
        Your camera stays on your screen: it is not sent or recorded.
      </p>
      {children}
    </section>
  );
}

/** The transcript card: the conversation, and the reply box below it. */
export function TranscriptCard({
  live,
  children,
}: {
  live: boolean;
  children: ReactNode;
}) {
  return (
    <section
      aria-label="Call transcript"
      className="space-y-3 rounded-2xl border border-border-slate bg-white p-4 shadow-sm"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-navy">Call transcript</h2>
        {live ? (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <span aria-hidden className="size-2 rounded-full bg-green-lime" />
            Live
          </span>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** Who the person is talking to, at the top of the side panel. */
export function PersonaCard({
  name,
  role,
  badge,
  imageUrl,
}: {
  name: string;
  role: string;
  badge: string;
  imageUrl: string | null;
}) {
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-linear-to-br from-navy to-[#1d4e89] p-4 text-white shadow-sm">
      {imageUrl ? (
        <CoachAvatar
          name={name}
          imageUrl={imageUrl}
          size={48}
          className="ring-2 ring-white/40"
        />
      ) : (
        <span
          aria-hidden
          className="grid size-12 place-items-center rounded-full bg-white/15"
        >
          <UserRoundIcon className="size-6" />
        </span>
      )}
      <div className="min-w-0">
        <p className="truncate font-bold">{name}</p>
        <p className="truncate text-xs text-white/70">{role}</p>
        <span className="mt-1 inline-block rounded-full bg-green-lime/90 px-2 py-0.5 text-[10px] font-bold text-navy">
          {badge}
        </span>
      </div>
    </div>
  );
}

/** A titled box in the side panel, e.g. the scenario. */
export function SidePanelSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="space-y-2 rounded-2xl border border-border-slate bg-white p-4 shadow-sm"
    >
      <h2 className="flex items-center gap-2 text-sm font-bold text-navy">
        <span
          aria-hidden
          className="grid size-7 place-items-center rounded-lg bg-amber-100 text-amber-700"
        >
          <MessageSquareTextIcon className="size-4" />
        </span>
        {title}
      </h2>
      <div className="text-sm leading-relaxed text-slate-600">{children}</div>
    </section>
  );
}

/** Starts the same session again, after saying what happens to this one. */
export function RestartButton({
  what,
  pending,
  onRestart,
}: {
  /** "role-play" or "conversation". */
  what: string;
  pending: boolean;
  onRestart: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        className="w-full"
        disabled={pending}
        onClick={() => setOpen(true)}
      >
        <RotateCcwIcon aria-hidden />
        {pending ? "Restarting…" : `Restart ${what}`}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Restart this {what}?</DialogTitle>
            <DialogDescription>
              A new {what} starts from the beginning. This one stays in your
              History, unfinished and without feedback.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setOpen(false)}
            >
              Keep going
            </Button>
            <Button
              type="button"
              onClick={() => {
                setOpen(false);
                onRestart();
              }}
            >
              Restart
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
