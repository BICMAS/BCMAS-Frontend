/**
 * Test double for @heygen/liveavatar-web-sdk and the app's /api/avatar routes.
 * Use with: vi.mock("@heygen/liveavatar-web-sdk", () => import("@/features/ai/__tests__/fake-heygen"));
 */
import { vi } from "vitest";

export const heygen = {
  handlers: {} as Record<string, () => void>,
  messages: [] as Record<string, unknown>[],
  started: 0,
  stopped: 0,
};

export function resetHeygen() {
  Object.assign(heygen, { handlers: {}, messages: [], started: 0, stopped: 0 });
}

export const SessionEvent = { SESSION_STREAM_READY: "session.stream_ready", SESSION_DISCONNECTED: "session.disconnected" };
export const AgentEventsEnum = { AVATAR_SPEAK_STARTED: "avatar.speak_started", AVATAR_SPEAK_ENDED: "avatar.speak_ended" };

export class LiveAvatarSession {
  protected _sessionEventSocket: { readyState: number; send: (message: string) => void } | null = null;
  private ids = 0;
  on(event: string, handler: () => void) {
    heygen.handlers[event] = handler;
  }
  async start() {
    heygen.started += 1;
    this._sessionEventSocket = { readyState: WebSocket.OPEN, send: (m) => heygen.messages.push(JSON.parse(m) as Record<string, unknown>) };
    heygen.handlers[SessionEvent.SESSION_STREAM_READY]?.();
  }
  async stop() {
    heygen.stopped += 1;
  }
  attach() {}
  protected generateEventId() {
    this.ids += 1;
    return `e${this.ids}`;
  }
}

/** Bodies the page sent to POST /api/avatar/session, since the last stubAvatarRoutes(). */
export const sessionRequests: unknown[] = [];

/** Stubs fetch for the avatar routes (HeyGen, Google voice). Returns the texts sent to be spoken. */
export function stubAvatarRoutes() {
  const spoken: string[] = [];
  sessionRequests.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).endsWith("/speech")) {
        spoken.push((JSON.parse(String(init?.body)) as { text: string }).text);
        return new Response(new Uint8Array(4_800));
      }
      if (init?.method === "POST") sessionRequests.push(JSON.parse(String(init.body)));
      return init?.method === "POST"
        ? Response.json({ token: "t1", provider: "heygen" })
        : Response.json({ available: true, provider: "heygen", voice: "Google Cloud" });
    }),
  );
  return spoken;
}
