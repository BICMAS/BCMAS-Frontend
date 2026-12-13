"use client";

import { useCallback } from "react";

import { useCoachSpeech } from "./coach-voice";
import { useVideoCoach, type VideoRole } from "./use-video-coach";

/**
 * How an AI avatar (coach or interviewer) speaks: on the video avatar while it runs, otherwise in the
 * browser's own voice when that is switched on. Used where the text is fixed, such as interview questions.
 */
export function useAvatarVoice(role: VideoRole = "coach", minutes?: number) {
  const speech = useCoachSpeech();
  const video = useVideoCoach(role, minutes);
  const videoOn = video.status === "on";
  const { interrupt, speak: speakOnVideo } = video;
  const { stop: stopSpeech, speak: speakInBrowser, enabled: browserVoiceOn } = speech;

  /** Stops whatever is being said. */
  const stop = useCallback(() => {
    stopSpeech();
    interrupt();
  }, [stopSpeech, interrupt]);

  /** Says the text; `always` uses the browser's voice even when it is switched off (an explicit "repeat"). */
  const say = useCallback(
    async (text: string, always = false) => {
      if (videoOn && (await speakOnVideo(text))) return;
      if (always || browserVoiceOn) speakInBrowser(text);
    },
    [videoOn, speakOnVideo, browserVoiceOn, speakInBrowser],
  );

  return {
    speech,
    video,
    videoOn,
    say,
    stop,
    /** Something will be heard when `say` is called without `always`. */
    canSpeak: videoOn || browserVoiceOn,
    speaking: speech.speaking || video.speaking,
  };
}
