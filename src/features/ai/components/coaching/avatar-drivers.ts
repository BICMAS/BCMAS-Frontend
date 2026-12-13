"use client";

/**
 * The avatar providers behind the video coach. Each one takes the speech audio our server makes
 * (16-bit mono PCM, at the rate the provider needs) and plays it as a talking face. Neither provider
 * writes replies or hears the employee: the microphone is never opened for them.
 */

export type AvatarProvider = "simli" | "heygen";

/** Named on screen, so employees know who makes the video. */
export const PROVIDER_LABEL: Record<AvatarProvider, string> = {
  simli: "Simli",
  heygen: "HeyGen",
};

export type AvatarEvents = {
  onSpeaking: (speaking: boolean) => void;
  /** The provider ended the session (time limit, idle, network). */
  onEnded: () => void;
};

export type AvatarDriver = {
  /** Audio is sent in chunks of this many bytes (whole 16-bit samples). */
  chunkBytes: number;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  send: (bytes: Uint8Array) => void;
  /** Marks the end of one reply. */
  end: () => void;
  /** Drops what has not been spoken yet. */
  clear: () => void;
};

export type MediaElements = {
  video: HTMLVideoElement;
  audio: HTMLAudioElement;
};

export function createAvatarDriver(provider: AvatarProvider, token: string, media: MediaElements, events: AvatarEvents) {
  return provider === "heygen" ? createHeygenDriver(token, media, events) : createSimliDriver(token, media, events);
}

/** Simli plays about 188 ms per chunk of this size (16 kHz). */
const SIMLI_CHUNK_BYTES = 6000;

async function createSimliDriver(token: string, { video, audio }: MediaElements, events: AvatarEvents): Promise<AvatarDriver> {
  const { SimliClient, LogLevel } = await import("simli-client");
  const client = new SimliClient(token, video, audio, null, LogLevel.ERROR);
  client.on("speaking", () => events.onSpeaking(true));
  client.on("silent", () => events.onSpeaking(false));
  client.on("stop", () => events.onEnded());
  return {
    chunkBytes: SIMLI_CHUNK_BYTES,
    start: () => client.start(),
    stop: () => client.stop(),
    send: (bytes) => client.sendAudioData(bytes),
    end: () => {},
    clear: () => client.ClearBuffer(),
  };
}

/** 400 ms at 24 kHz, the size HeyGen's own SDK starts with. */
const HEYGEN_CHUNK_BYTES = 19_200;

/** Base64 for one audio chunk, as HeyGen's speak messages carry it. */
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

/**
 * HeyGen LiveAvatar in LITE mode. The SDK joins the video room and opens the session's command socket;
 * speech goes over that socket as `agent.speak` chunks of one utterance, closed by `agent.speak_end`.
 * The SDK's own `repeatAudio` needs the whole reply first, so replies are streamed here instead,
 * with the same messages (see @heygen/liveavatar-web-sdk, sendCommandEventToWebSocket).
 */
async function createHeygenDriver(token: string, { video }: MediaElements, events: AvatarEvents): Promise<AvatarDriver> {
  const { LiveAvatarSession, SessionEvent, AgentEventsEnum } = await import("@heygen/liveavatar-web-sdk");

  class StreamingSession extends LiveAvatarSession {
    private utterance: string | null = null;
    /** Whether the avatar is talking, from HeyGen's speak events. */
    talking = false;

    private command(message: object) {
      const socket = this._sessionEventSocket;
      if (!socket || socket.readyState !== WebSocket.OPEN) return false;
      socket.send(JSON.stringify(message));
      return true;
    }

    speakChunk(bytes: Uint8Array) {
      this.utterance ??= this.generateEventId();
      if (!this.command({ type: "agent.speak", event_id: this.utterance, audio: toBase64(bytes) })) throw new Error("The avatar is not connected");
    }

    endSpeech() {
      if (!this.utterance) return;
      this.command({ type: "agent.speak_end", event_id: this.utterance });
      this.utterance = null;
    }

    /** Stops the current reply, if there is one (nothing is sent when the avatar is quiet). */
    cancelSpeech() {
      if (!this.utterance && !this.talking) return;
      this.utterance = null;
      this.talking = false;
      this.command({ type: "agent.interrupt", event_id: this.generateEventId() });
    }
  }

  const session = new StreamingSession(token, {
    // The coach only speaks; our own speech input (when the employee turns it on) does the listening.
    voiceChat: { autoStart: false },
  });
  session.on(SessionEvent.SESSION_STREAM_READY, () => session.attach(video));
  const talking = (on: boolean) => {
    session.talking = on;
    events.onSpeaking(on);
  };
  session.on(AgentEventsEnum.AVATAR_SPEAK_STARTED, () => talking(true));
  session.on(AgentEventsEnum.AVATAR_SPEAK_ENDED, () => talking(false));
  session.on(SessionEvent.SESSION_DISCONNECTED, () => events.onEnded());

  return {
    chunkBytes: HEYGEN_CHUNK_BYTES,
    start: () => session.start(),
    stop: () => session.stop(),
    send: (bytes) => session.speakChunk(bytes),
    end: () => session.endSpeech(),
    clear: () => {
      session.cancelSpeech();
      events.onSpeaking(false);
    },
  };
}
