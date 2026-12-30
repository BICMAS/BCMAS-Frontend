"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { BCMS_V1 } from "@/lib/bcms-client";

import type { CoachId } from "./coach-avatar";
import { type AvatarDriver, type AvatarProvider, createAvatarDriver } from "./avatar-drivers";

export type VideoCoachStatus = "off" | "connecting" | "on";

/** What each screen calls the video avatar, and what stays available without it. */
export type VideoRole = "coach" | "interviewer";

const MESSAGES = {
  coach: {
    limit: "The video coach has reached its hourly limit. Please try again later.",
    start: "The video coach could not start. Your coach is still here in text.",
    ended: "The video coach session ended. You can start it again.",
    voice: "The video coach could not speak that reply. You can read it below.",
    allowance: "You have used this month's video coach minutes. Your coach is still here in text.",
    plan: "The video coach is not part of your organisation's plan. Your coach is still here in text.",
  },
  interviewer: {
    limit: "The video interviewer has reached its hourly limit. Please try again later.",
    start: "The video interviewer could not start. You can carry on with the questions on screen.",
    ended: "The video interviewer session ended. You can start it again; your answers are kept.",
    voice: "The video interviewer could not read that question. You can read it on screen.",
    allowance: "The video interviewer has no minutes left. You can carry on with the questions on screen.",
    plan: "The video interviewer is not available. You can carry on with the questions on screen.",
  },
} as const;

/**
 * The video coach (trial; Simli or HeyGen LiveAvatar, chosen on the server). It only speaks replies
 * the AI coach has already written. Provider details live in avatar-drivers.ts.
 */
/**
 * `minutes`: an interview's planned length, so its session is long enough (the coach's is 10 minutes).
 * `coach`: the female or male coach; used only when the server offers the choice (`coachChoice`).
 */
export function useVideoCoach(role: VideoRole = "coach", minutes?: number, coach?: CoachId) {
  const MESSAGE = MESSAGES[role];
  const [available, setAvailable] = useState(false);
  /** Who makes the voice, named in the on-screen note. */
  const [voice, setVoice] = useState<string | null>(null);
  /** Who makes the video, named in the same note. */
  const [provider, setProvider] = useState<AvatarProvider | null>(null);
  /** Whether a female and a male coach both have their own video face and voice. */
  const [coachChoice, setCoachChoice] = useState(false);
  const [status, setStatus] = useState<VideoCoachStatus>("off");
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const client = useRef<AvatarDriver | null>(null);
  const attempt = useRef(0);
  const speech = useRef<AbortController | null>(null);
  /** The coach the running session was started with, so the voice always matches the face. */
  const sessionCoach = useRef<CoachId | undefined>(undefined);
  /** BCMS's id for the running session, which BCMS counts against the month until it is told it ended. */
  const bcmsSession = useRef<string | null>(null);
  /** Changes when BCMS has counted a session, so the minutes left can be read again. */
  const [usageVersion, setUsageVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch(role === "interviewer" ? "/api/avatar/session?purpose=interview" : "/api/avatar/session")
      .then((r) => (r.ok ? (r.json() as Promise<{ available?: boolean; voice?: string | null; provider?: AvatarProvider | null; coachChoice?: boolean }>) : null))
      .then((body) => {
        if (cancelled) return;
        setAvailable(body?.available === true);
        setVoice(body?.voice ?? null);
        setProvider(body?.provider ?? null);
        setCoachChoice(body?.coachChoice === true);
      })
      .catch(() => {
        /* Not available: the coach portrait stays. */
      });
    return () => {
      cancelled = true;
    };
  }, [role]);

  /**
   * Ends the session without touching React state (safe in cleanup), and tells BCMS so only the minutes
   * it ran count. `keepalive` lets that reach BCMS when the page is closing. Resolves once BCMS has it.
   */
  const release = useCallback((): Promise<void> => {
    attempt.current += 1;
    speech.current?.abort();
    speech.current = null;
    const live = client.current;
    client.current = null;
    void live?.stop().catch(() => {});
    const id = bcmsSession.current;
    bcmsSession.current = null;
    if (!id) return Promise.resolve();
    return fetch(`${BCMS_V1}/avatar/sessions/${encodeURIComponent(id)}/end`, { method: "POST", keepalive: true }).then(
      () => undefined,
      () => undefined, // Not reached: BCMS counts the session's whole length, as before.
    );
  }, []);

  /** Ends the session, then has the minutes left read again once BCMS has counted it. */
  const endSession = useCallback(() => {
    void release().then(() => setUsageVersion((v) => v + 1));
  }, [release]);

  useEffect(() => {
    // Leaving the page must end the session, so it stops using minutes.
    window.addEventListener("pagehide", release);
    return () => {
      window.removeEventListener("pagehide", release);
      release();
    };
  }, [release]);

  const stop = useCallback(() => {
    endSession();
    setStatus("off");
    setSpeaking(false);
  }, [endSession]);

  const start = useCallback(async () => {
    const video = videoRef.current;
    const audio = audioRef.current;
    if (!video || !audio) return;
    release();
    const id = attempt.current;
    const isCurrent = () => attempt.current === id;
    sessionCoach.current = coachChoice ? coach : undefined;
    setError(null);
    setStatus("connecting");
    try {
      const response = await fetch("/api/avatar/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(role === "interviewer" ? { purpose: "interview", minutes } : { purpose: "coach", coach: sessionCoach.current }),
      });
      if (!response.ok) {
        const reason = ((await response.json().catch(() => null)) as { error?: unknown } | null)?.error;
        throw new Error(reason === "allowance" || reason === "plan" ? reason : response.status === 429 ? "limit" : "start");
      }
      const { token, provider, sessionId } = (await response.json()) as {
        token: string;
        provider?: AvatarProvider;
        sessionId?: string;
      };
      // Kept even if this start was cancelled meanwhile, so the session is still ended.
      if (sessionId) {
        if (isCurrent()) bcmsSession.current = sessionId;
        else
          void fetch(`${BCMS_V1}/avatar/sessions/${encodeURIComponent(sessionId)}/end`, { method: "POST", keepalive: true }).catch(
            () => {},
          );
      }
      const next = await createAvatarDriver(provider ?? "simli", token, { video, audio }, {
        onSpeaking: (on) => isCurrent() && setSpeaking(on),
        onEnded: () => {
          if (!isCurrent()) return;
          endSession();
          setStatus("off");
          setSpeaking(false);
          setError(MESSAGE.ended);
        },
      });
      if (!isCurrent()) return;
      client.current = next;
      await next.start();
      if (isCurrent()) setStatus("on");
      else void next.stop().catch(() => {});
    } catch (e) {
      if (!isCurrent()) return;
      endSession();
      setStatus("off");
      const reason = e instanceof Error ? e.message : "";
      setError(reason === "limit" || reason === "allowance" || reason === "plan" ? MESSAGE[reason] : MESSAGE.start);
    }
  }, [release, endSession, MESSAGE, role, minutes, coach, coachChoice]);

  /** Stops the current sentence, keeping the session. */
  const interrupt = useCallback(() => {
    speech.current?.abort();
    speech.current = null;
    client.current?.clear();
    setSpeaking(false);
  }, []);

  /** Speaks a reply. False when nothing could be spoken, so the caller can fall back. */
  const speak = useCallback(async (text: string): Promise<boolean> => {
    const live = client.current;
    if (!live || !text.trim()) return false;
    speech.current?.abort();
    live.clear();
    const controller = new AbortController();
    speech.current = controller;
    let sent = false;
    const send = (bytes: Uint8Array) => {
      if (client.current !== live || controller.signal.aborted) return;
      live.send(bytes);
      sent = true;
    };
    try {
      const response = await fetch("/api/avatar/speech", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, coach: sessionCoach.current }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) throw new Error("voice");
      const reader = response.body.getReader();
      let pending = new Uint8Array(0);
      for (;;) {
        const { done, value } = await reader.read();
        if (value) {
          const joined = new Uint8Array(pending.length + value.length);
          joined.set(pending);
          joined.set(value, pending.length);
          let at = 0;
          for (; joined.length - at >= live.chunkBytes; at += live.chunkBytes) send(joined.slice(at, at + live.chunkBytes));
          pending = joined.slice(at);
        }
        if (done) break;
      }
      const whole = pending.length - (pending.length % 2);
      if (whole) send(pending.slice(0, whole));
      if (sent && client.current === live && !controller.signal.aborted) live.end();
      return sent;
    } catch {
      // Interrupted on purpose is not a failure.
      if (controller.signal.aborted) return true;
      setError(MESSAGE.voice);
      return sent;
    } finally {
      if (speech.current === controller) speech.current = null;
    }
  }, [MESSAGE]);

  return {
    available,
    coachChoice,
    voice,
    provider,
    status,
    speaking,
    error,
    usageVersion,
    videoRef,
    audioRef,
    start,
    stop,
    speak,
    interrupt,
  };
}

export type VideoCoach = ReturnType<typeof useVideoCoach>;
