"use client";

import { VideoIcon, VideoOffIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { PROVIDER_LABEL } from "./avatar-drivers";
import type { VideoCoach } from "./use-video-coach";

/** Offers the video coach (or interviewer), explains it, and shows the video while it runs. */
export function VideoCoachPanel({
  name,
  label = "video coach",
  spoken = "The AI coach's replies are",
  echoes = true,
  voice,
  provider,
  status,
  error,
  videoRef,
  audioRef,
  start,
  stop,
}: Pick<VideoCoach, "voice" | "provider" | "status" | "error" | "videoRef" | "audioRef" | "start" | "stop"> & {
  name: string;
  /** What the feature is called on the buttons, e.g. "video interviewer". */
  label?: string;
  /** What is sent to make the voice, as the start of a sentence, e.g. "The interview questions are". */
  spoken?: string;
  /** Whether what is spoken can repeat the person's own words (the coach's replies can). */
  echoes?: boolean;
}) {
  const on = status === "on";
  return (
    <section
      aria-label={label.charAt(0).toUpperCase() + label.slice(1)}
      // While the video runs it stays in view at the top as the conversation scrolls beneath it.
      className={cn("space-y-3 rounded-2xl border border-border-slate bg-white p-5 shadow-sm", status !== "off" && "sticky top-0 z-10")}
    >
      {/* Always in the page: the connection needs the elements before the first picture. */}
      <div className={cn("flex justify-center", status === "off" && "hidden")}>
        {/* The face is square: as wide as the panel allows, but no taller than half the screen, so the chat stays visible. */}
        <video
          ref={videoRef}
          autoPlay
          playsInline
          aria-label={`${name}, ${label}`}
          className="aspect-square w-full max-w-[min(100%,50vh)] rounded-xl bg-slate-100 object-cover"
        />
      </div>
      <audio ref={audioRef} autoPlay className="hidden" />
      {status === "off" ? (
        <p className="text-xs leading-relaxed text-slate-500">
          See and hear {name} on video (trial). {spoken} sent to {voice ?? "a voice service"} to make the voice, and that audio to{" "}
          {provider ? PROVIDER_LABEL[provider] : "a video service"} to make the video.{echoes ? " A reply can repeat things you said." : ""} Your own
          messages, answers and camera are not sent to them.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant={on ? "secondary" : "default"} size="sm" onClick={() => (status === "off" ? void start() : stop())}>
          {status === "off" ? <VideoIcon aria-hidden /> : <VideoOffIcon aria-hidden />}
          {status === "off" ? `Start ${label}` : status === "connecting" ? "Cancel" : `Stop ${label}`}
        </Button>
        <span aria-live="polite" className="text-xs text-slate-500">
          {status === "connecting" ? "Connecting…" : (error ?? "")}
        </span>
      </div>
    </section>
  );
}
