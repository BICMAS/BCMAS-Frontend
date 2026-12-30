import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CoachWelcome } from "../components/coaching/coaching-dashboard";
import { ConversationView } from "../components/coaching/conversation-view";
import { RoleplayView } from "../components/coaching/roleplay-view";
import { mockClient, renderWithAi } from "../testing";

// Video coach trial: Simli or HeyGen speaks what the AI coach wrote; everything else is unchanged.

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const simli = vi.hoisted(() => ({
  handlers: {} as Record<string, (detail?: string) => void>,
  sent: [] as number[],
  started: 0,
  stopped: 0,
  cleared: 0,
  fail: false,
}));
vi.mock("simli-client", () => ({
  LogLevel: { ERROR: 0 },
  SimliClient: class {
    on(event: string, handler: () => void) {
      simli.handlers[event] = handler;
    }
    async start() {
      if (simli.fail) throw "ERROR: INVALID_FACE_ID";
      simli.started += 1;
    }
    async stop() {
      simli.stopped += 1;
    }
    ClearBuffer() {
      simli.cleared += 1;
    }
    sendAudioData(bytes: Uint8Array) {
      simli.sent.push(bytes.length);
    }
  },
}));

const heygen = vi.hoisted(() => ({
  handlers: {} as Record<string, () => void>,
  messages: [] as Record<string, unknown>[],
  token: "",
  config: null as unknown,
  started: 0,
  stopped: 0,
  attached: 0,
}));
vi.mock("@heygen/liveavatar-web-sdk", () => ({
  SessionEvent: { SESSION_STREAM_READY: "session.stream_ready", SESSION_DISCONNECTED: "session.disconnected" },
  AgentEventsEnum: { AVATAR_SPEAK_STARTED: "avatar.speak_started", AVATAR_SPEAK_ENDED: "avatar.speak_ended" },
  LiveAvatarSession: class {
    protected _sessionEventSocket: { readyState: number; send: (message: string) => void } | null = null;
    private ids = 0;
    constructor(token: string, config: unknown) {
      heygen.token = token;
      heygen.config = config;
    }
    on(event: string, handler: () => void) {
      heygen.handlers[event] = handler;
    }
    async start() {
      heygen.started += 1;
      this._sessionEventSocket = { readyState: WebSocket.OPEN, send: (m) => heygen.messages.push(JSON.parse(m) as Record<string, unknown>) };
      heygen.handlers["session.stream_ready"]?.();
    }
    async stop() {
      heygen.stopped += 1;
    }
    attach() {
      heygen.attached += 1;
    }
    protected generateEventId() {
      this.ids += 1;
      return `e${this.ids}`;
    }
  },
}));

let available = true;
let coachChoice = false;
let provider: "simli" | "heygen" | undefined;
let spoken: string[] = [];
/** BCMS's ids for the sessions started, in order. */
let sessions = 0;
let usage = { month: "2026-12", usedMinutes: 33, allowanceMinutes: 120, remainingMinutes: 87 };
const route = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
  if (String(url).endsWith("/speech")) {
    spoken.push((JSON.parse(String(init?.body)) as { text: string }).text);
    return new Response(new Uint8Array(13_001));
  }
  if (String(url).includes("/api/bcms/v1/avatar/sessions/")) return Response.json({ minutes: 1 });
  if (String(url).endsWith("/api/bcms/v1/avatar/usage")) return Response.json(usage);
  return init?.method === "POST"
    ? Response.json({ token: "t1", provider, sessionId: `bcms-${(sessions += 1)}` })
    : Response.json({ available, provider, voice: "Google Cloud", coachChoice });
});
/** The BCMS sessions the browser said had stopped. */
const ended = () =>
  route.mock.calls
    .filter(([url, init]) => String(url).endsWith("/end") && init?.method === "POST")
    .map(([url, init]) => ({ url: String(url), keepalive: init?.keepalive }));

beforeEach(() => {
  Object.assign(simli, { handlers: {}, sent: [], started: 0, stopped: 0, cleared: 0, fail: false });
  Object.assign(heygen, { handlers: {}, messages: [], token: "", config: null, started: 0, stopped: 0, attached: 0 });
  available = true;
  coachChoice = false;
  window.localStorage.setItem("bcms-coach", "female"); // a choice outlives a test, also in memory
  route.mockClear();
  provider = undefined;
  spoken = [];
  sessions = 0;
  usage = { month: "2026-12", usedMinutes: 33, allowanceMinutes: 120, remainingMinutes: 87 };
  vi.stubGlobal("fetch", route);
});
afterEach(() => vi.unstubAllGlobals());

async function open() {
  const client = mockClient();
  const started = await client.startConversation({ mode: "performance" });
  const view = renderWithAi(<ConversationView conversationId={started.conversation_id} />, client);
  await screen.findByText(/What would you like to focus on today/);
  return view;
}

describe("Video coach", () => {
  it("is not offered when it is not set up; the coach portrait stays", async () => {
    available = false;
    await open();
    expect(screen.queryByRole("button", { name: "Start video coach" })).toBeNull();
    expect(screen.getByRole("region", { name: /Sara, Your AI development coach/ })).toBeTruthy();
  });

  it("explains what is shared and starts only when asked", async () => {
    await open();
    const button = await screen.findByRole("button", { name: "Start video coach" });
    const note = screen.getByText(/sent to our voice and video services to create Sara's voice and video.*A reply can repeat things you said/);
    // The services are not named.
    expect(note.textContent).not.toMatch(/ElevenLabs|Simli|HeyGen|Google Cloud/);
    expect(simli.started).toBe(0);
    await userEvent.click(button);
    expect(await screen.findByRole("button", { name: "Stop video coach" })).toBeTruthy();
    expect(simli.started).toBe(1);
    // The video plays in the coach's tile, beside the person's own.
    const tile = screen.getByRole("region", { name: /Sara, Your AI development coach/ });
    expect(within(tile).getByLabelText("Sara, video coach").tagName).toBe("VIDEO");
    expect(screen.getByRole("region", { name: "Your camera" })).toBeTruthy();
  });

  it("speaks the coach's reply in whole samples, not the employee's message", async () => {
    await open();
    await userEvent.click(await screen.findByRole("button", { name: "Start video coach" }));
    await screen.findByRole("button", { name: "Stop video coach" });
    await userEvent.type(screen.getByLabelText("Message"), "I want to publish our API standard{Enter}");
    await waitFor(() => expect(simli.sent).toEqual([6000, 6000, 1000])); // the odd last byte is dropped
    expect(spoken).toHaveLength(1);
    expect(spoken[0]).not.toBe("I want to publish our API standard");
  });

  it("is offered in every role-play, with the character in the video face, and speaks their reply", async () => {
    const client = mockClient();
    const scenario = (await client.listScenarios()).find((s) => s.persona.name === "Sam Patel")!;
    const session = await client.startSession(scenario.scenario_id);
    renderWithAi(<RoleplayView sessionId={session.session_id} />, client);
    const start = await screen.findByRole("button", { name: "Start video coach" });
    // Sam has no portrait of his own: on video he takes the coach's face, shown before the video starts too.
    const tile = screen.getByRole("region", { name: "Sam Patel, Engineering Lead" });
    expect(within(tile).getByRole("img", { name: "Sam Patel's portrait" }).getAttribute("src")).toBe("/coach/sara.jpg");
    expect(screen.getByText(/Sam Patel's replies are sent to our voice and video services to create Sam Patel's voice/)).toBeTruthy();
    // With a single video face, there is no face to choose.
    expect(screen.queryByRole("radiogroup", { name: "Sam Patel's face on video" })).toBeNull();
    await userEvent.click(start);
    await screen.findByRole("button", { name: "Stop video coach" });
    await userEvent.type(screen.getByLabelText("Message"), "Here is the retention plan{Enter}");
    await waitFor(() => expect(spoken).toHaveLength(1));
  });

  it("falls back with a message when Simli refuses", async () => {
    simli.fail = true;
    await open();
    await userEvent.click(await screen.findByRole("button", { name: "Start video coach" }));
    expect(await screen.findByText(/could not start/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start video coach" })).toBeTruthy();
  });

  it("ends the session on stop, when Simli ends it, and on leaving", async () => {
    const { unmount } = await open();
    await userEvent.click(await screen.findByRole("button", { name: "Start video coach" }));
    await userEvent.click(await screen.findByRole("button", { name: "Stop video coach" }));
    expect(simli.stopped).toBe(1);
    await userEvent.click(screen.getByRole("button", { name: "Start video coach" }));
    await screen.findByRole("button", { name: "Stop video coach" });
    await waitFor(() => simli.handlers.stop!());
    expect(await screen.findByText(/session ended/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Start video coach" }));
    await screen.findByRole("button", { name: "Stop video coach" });
    const before = simli.stopped;
    unmount();
    expect(simli.stopped).toBe(before + 1);
  });

  it("tells BCMS each time the video stops, even when the page closes, so only the minutes it ran count", async () => {
    const { unmount } = await open();
    await userEvent.click(await screen.findByRole("button", { name: "Start video coach" }));
    await userEvent.click(await screen.findByRole("button", { name: "Stop video coach" }));
    expect(ended()).toEqual([{ url: "/api/bcms/v1/avatar/sessions/bcms-1/end", keepalive: true }]);
    // Ended by Simli.
    await userEvent.click(screen.getByRole("button", { name: "Start video coach" }));
    await screen.findByRole("button", { name: "Stop video coach" });
    await waitFor(() => simli.handlers.stop!());
    await screen.findByText(/session ended/);
    expect(ended().at(-1)?.url).toBe("/api/bcms/v1/avatar/sessions/bcms-2/end");
    // Leaving the page.
    await userEvent.click(screen.getByRole("button", { name: "Start video coach" }));
    await screen.findByRole("button", { name: "Stop video coach" });
    unmount();
    expect(ended().map((e) => e.url)).toEqual([
      "/api/bcms/v1/avatar/sessions/bcms-1/end",
      "/api/bcms/v1/avatar/sessions/bcms-2/end",
      "/api/bcms/v1/avatar/sessions/bcms-3/end",
    ]);
    expect(ended().every((e) => e.keepalive)).toBe(true);
  });

  it("ends the session at BCMS when the video cannot start after all", async () => {
    simli.fail = true;
    await open();
    await userEvent.click(await screen.findByRole("button", { name: "Start video coach" }));
    expect(await screen.findByText(/could not start/)).toBeTruthy();
    await waitFor(() => expect(ended().map((e) => e.url)).toEqual(["/api/bcms/v1/avatar/sessions/bcms-1/end"]));
  });

  it("shows the minutes left with Simli, and reads them again once a session is counted", async () => {
    vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
    provider = "simli";
    try {
      await open();
      expect(await screen.findByText("87 of 120 video coach minutes left this month.")).toBeTruthy();
      await userEvent.click(screen.getByRole("button", { name: "Start video coach" }));
      await screen.findByRole("button", { name: "Stop video coach" });
      usage = { ...usage, usedMinutes: 35, remainingMinutes: 85 };
      await userEvent.click(screen.getByRole("button", { name: "Stop video coach" }));
      expect(await screen.findByText("85 of 120 video coach minutes left this month.")).toBeTruthy();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("Choice of coach", () => {
  const bodies = (path: string) =>
    route.mock.calls.filter(([url, init]) => String(url).endsWith(path) && init?.method === "POST").map(([, init]) => JSON.parse(String(init!.body)) as { coach?: string });

  it("works without video, on the home page and in a conversation", async () => {
    available = false;
    const home = renderWithAi(<CoachWelcome firstName="Ada" />, mockClient());
    await userEvent.click(await screen.findByRole("radio", { name: "Jordan (male)" }));
    expect(screen.getByText(/Hi Ada, I'm Jordan/)).toBeTruthy();
    // Each coach shows a still of their own video face.
    expect(screen.getByRole("img", { name: "Jordan's portrait" }).getAttribute("src")).toBe("/coach/jordan.jpg");
    await userEvent.click(screen.getByRole("radio", { name: "Sara (female)" }));
    expect(screen.getByRole("img", { name: "Sara's portrait" }).getAttribute("src")).toBe("/coach/sara.jpg");
    await userEvent.click(screen.getByRole("radio", { name: "Jordan (male)" }));
    home.unmount();
    await open();
    expect(screen.getByRole("region", { name: /Jordan, Your AI development coach/ })).toBeTruthy();
    await userEvent.click(screen.getByRole("radio", { name: "Sara (female)" }));
    expect(screen.getByRole("region", { name: /Sara, Your AI development coach/ })).toBeTruthy();
  });

  it("offers video only with the female coach when a single face is set up", async () => {
    await open();
    await screen.findByRole("button", { name: "Start video coach" });
    await userEvent.click(screen.getByRole("radio", { name: "Jordan (male)" }));
    expect(screen.queryByRole("button", { name: "Start video coach" })).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "Sara (female)" }));
    await userEvent.click(screen.getByRole("button", { name: "Start video coach" }));
    await screen.findByRole("button", { name: "Stop video coach" });
    expect(bodies("/session")).toEqual([{ purpose: "coach" }]);
  });

  it("changes the name, face and voice, and cannot be changed during a session", async () => {
    coachChoice = true;
    await open();
    await userEvent.click(await screen.findByRole("radio", { name: "Jordan (male)" }));
    expect(screen.getByRole("region", { name: /Jordan, Your AI development coach/ })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Start video coach" }));
    await screen.findByRole("button", { name: "Stop video coach" });
    expect(bodies("/session")).toEqual([{ purpose: "coach", coach: "male" }]);
    expect(screen.queryByRole("radiogroup", { name: "Choose your coach" })).toBeNull();
    await userEvent.type(screen.getByLabelText("Message"), "Hello{Enter}");
    await waitFor(() => expect(bodies("/speech")).toMatchObject([{ coach: "male" }]));
  });

  it("lets the person pick the character's face on video, by default the coach they chose", async () => {
    coachChoice = true;
    window.localStorage.setItem("bcms-coach", "male");
    const client = mockClient();
    const scenario = (await client.listScenarios()).find((s) => s.persona.name === "Sam Patel")!;
    const session = await client.startSession(scenario.scenario_id);
    renderWithAi(<RoleplayView sessionId={session.session_id} />, client);
    const picker = await screen.findByRole("radiogroup", { name: "Sam Patel's face on video" });
    const tile = screen.getByRole("region", { name: "Sam Patel, Engineering Lead" });
    expect(within(tile).getByRole("img", { name: "Sam Patel's portrait" }).getAttribute("src")).toBe("/coach/jordan.jpg");
    await userEvent.click(within(picker).getByRole("radio", { name: "Female" }));
    expect(within(tile).getByRole("img", { name: "Sam Patel's portrait" }).getAttribute("src")).toBe("/coach/sara.jpg");
    await userEvent.click(screen.getByRole("button", { name: "Start video coach" }));
    await waitFor(() => expect(bodies("/session")).toEqual([{ purpose: "coach", coach: "female" }]));
    // Fixed while the video runs.
    await screen.findByRole("button", { name: "Stop video coach" });
    expect(screen.queryByRole("radiogroup", { name: "Sam Patel's face on video" })).toBeNull();
    await userEvent.type(screen.getByLabelText("Message"), "Hello{Enter}");
    await waitFor(() => expect(bodies("/speech")).toMatchObject([{ coach: "female" }]));
  });

  it("keeps the face already in a character's portrait", async () => {
    coachChoice = true;
    window.localStorage.setItem("bcms-coach", "male");
    const client = mockClient();
    const scenario = (await client.listScenarios()).find((s) => s.persona.name === "Dana Okafor")!;
    const session = await client.startSession(scenario.scenario_id);
    renderWithAi(<RoleplayView sessionId={session.session_id} />, client);
    await userEvent.click(await screen.findByRole("button", { name: "Start video coach" }));
    await waitFor(() => expect(bodies("/session")).toEqual([{ purpose: "coach", coach: "female" }]));
  });
});

describe("Video coach with HeyGen", () => {
  beforeEach(() => {
    provider = "heygen";
  });

  it("starts without the microphone and shows the video, without naming HeyGen", async () => {
    await open();
    expect((await screen.findByText(/our voice and video services/)).textContent).not.toMatch(/HeyGen/);
    await userEvent.click(await screen.findByRole("button", { name: "Start video coach" }));
    expect(await screen.findByRole("button", { name: "Stop video coach" })).toBeTruthy();
    expect(heygen).toMatchObject({ token: "t1", started: 1, attached: 1, config: { voiceChat: { autoStart: false } } });
    const session = route.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(JSON.parse(String(session[1]!.body))).toEqual({ purpose: "coach" });
    expect(simli.started).toBe(0);
  });

  it("streams the coach's reply as one utterance of 24 kHz chunks, then ends it", async () => {
    await open();
    await userEvent.click(await screen.findByRole("button", { name: "Start video coach" }));
    await screen.findByRole("button", { name: "Stop video coach" });
    await userEvent.type(screen.getByLabelText("Message"), "I want to publish our API standard{Enter}");
    await waitFor(() => expect(heygen.messages.map((m) => m.type)).toEqual(["agent.speak", "agent.speak_end"]));
    const [speak, end] = heygen.messages;
    expect(speak).toMatchObject({ event_id: "e1" });
    expect(end).toEqual({ type: "agent.speak_end", event_id: "e1" });
    // 13,001 bytes from the server: whole samples only, as base64.
    expect(atob(speak!.audio as string)).toHaveLength(13_000);
  });

  it("interrupts only while the avatar is talking, and ends the session on stop and when HeyGen ends it", async () => {
    await open();
    await userEvent.click(await screen.findByRole("button", { name: "Start video coach" }));
    await screen.findByRole("button", { name: "Stop video coach" });
    heygen.handlers["avatar.speak_started"]!();
    await userEvent.type(screen.getByLabelText("Message"), "Tell me more{Enter}");
    await waitFor(() => expect(heygen.messages.map((m) => m.type)).toEqual(["agent.interrupt", "agent.speak", "agent.speak_end"]));
    await userEvent.click(screen.getByRole("button", { name: "Stop video coach" }));
    expect(heygen.stopped).toBe(1);
    await userEvent.click(screen.getByRole("button", { name: "Start video coach" }));
    await screen.findByRole("button", { name: "Stop video coach" });
    heygen.handlers["session.disconnected"]!();
    expect(await screen.findByText(/session ended/)).toBeTruthy();
  });
});
