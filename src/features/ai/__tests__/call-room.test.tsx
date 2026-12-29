import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConversationView } from "../components/coaching/conversation-view";
import { RoleplayView } from "../components/coaching/roleplay-view";
import { mockClient, renderWithAi } from "../testing";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

afterEach(() => {
  push.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function openRoleplay() {
  const client = mockClient();
  const scenario = (await client.listScenarios())[0]!;
  const session = await client.startSession(scenario.scenario_id);
  const start = vi.spyOn(client, "startSession");
  renderWithAi(<RoleplayView sessionId={session.session_id} />, client);
  await screen.findByRole("region", {
    name: `${session.persona.name}, ${session.persona.role}`,
  });
  return { client, scenario, session, start };
}

/** A camera whose tracks can be stopped; getUserMedia resolves with it, or fails with `error`. */
function fakeCamera(error?: string) {
  const track = { muted: false, stop: vi.fn(), addEventListener: vi.fn() };
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
  const getUserMedia = vi.fn(async () => {
    if (error) throw Object.assign(new Error(error), { name: error });
    return stream;
  });
  vi.stubGlobal("navigator", { ...navigator, mediaDevices: { getUserMedia } });
  return { track, stream, getUserMedia };
}

describe("Coaching call layout", () => {
  it("shows the role-play as a call: header with time, the two tiles, the transcript and the side panel", async () => {
    const { scenario, session } = await openRoleplay();
    expect(
      screen.getByRole("heading", { level: 1, name: session.title }),
    ).toBeTruthy();
    expect(
      screen.getByRole("timer", { name: "Time in session" }).textContent,
    ).toMatch(/^\d+:\d{2}$/);
    expect(screen.getByRole("region", { name: "Your camera" })).toBeTruthy();
    expect(
      screen.getByRole("region", { name: "Call transcript" }),
    ).toBeTruthy();
    const details = screen.getByRole("complementary", {
      name: "Session details",
    });
    expect(within(details).getByText(session.persona.name)).toBeTruthy();
    expect(await within(details).findByText(scenario.description)).toBeTruthy();
    expect(
      within(details).getByRole("button", { name: "End & get feedback" }),
    ).toBeTruthy();
  });

  it("counts the time in the session", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openRoleplay();
    const before = screen.getByRole("timer").textContent;
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    await waitFor(() =>
      expect(screen.getByRole("timer").textContent).not.toBe(before),
    );
    expect(screen.getByRole("timer").textContent).toMatch(/^1:0\d$/);
  });

  it("restarts a role-play only after confirming, with the same scenario", async () => {
    const { scenario, start } = await openRoleplay();
    await userEvent.click(
      screen.getByRole("button", { name: "Restart role-play" }),
    );
    expect(
      await screen.findByText(
        /This one stays in your History, unfinished and without feedback/,
      ),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Keep going" }));
    expect(start).not.toHaveBeenCalled();

    await userEvent.click(
      screen.getByRole("button", { name: "Restart role-play" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Restart" }),
    );
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        expect.stringMatching(/^\/ai\/coaching\/sessions\/cs_/),
      ),
    );
    expect(start).toHaveBeenCalledWith(scenario.scenario_id);
  });

  it("restarts a coaching conversation with the same type and topic", async () => {
    const client = mockClient();
    const started = await client.startConversation({
      mode: "career",
      topic: "My next role",
    });
    const start = vi.spyOn(client, "startConversation");
    renderWithAi(
      <ConversationView conversationId={started.conversation_id} />,
      client,
    );
    await screen.findByText(/What would you like to focus on today/);
    expect(
      screen.getByRole("heading", { level: 1, name: "My next role" }),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Restart conversation" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Restart" }),
    );
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        expect.stringMatching(/^\/ai\/coaching\/conversations\/cv_/),
      ),
    );
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "career", topic: "My next role" }),
    );
  });

  it("turns the person's camera on only when asked, without sound, and off again", async () => {
    const camera = fakeCamera();
    await openRoleplay();
    const tile = screen.getByRole("region", { name: "Your camera" });
    expect(camera.getUserMedia).not.toHaveBeenCalled();
    await userEvent.click(
      within(tile).getByRole("button", { name: "Turn on camera" }),
    );
    await within(tile).findByRole("button", { name: "Turn off camera" });
    expect(camera.getUserMedia).toHaveBeenCalledWith(
      expect.objectContaining({ audio: false }),
    );
    const video = within(tile).getByLabelText(
      "Your camera, shown only on your screen",
    ) as HTMLVideoElement;
    expect(video.srcObject).toBe(camera.stream);
    expect(video.muted).toBe(true);
    await userEvent.click(
      within(tile).getByRole("button", { name: "Turn off camera" }),
    );
    expect(camera.track.stop).toHaveBeenCalled();
    expect(
      within(tile).getByRole("button", { name: "Turn on camera" }),
    ).toBeTruthy();
  });

  it("says why the camera did not start", async () => {
    fakeCamera("NotAllowedError");
    await openRoleplay();
    const tile = screen.getByRole("region", { name: "Your camera" });
    await userEvent.click(
      within(tile).getByRole("button", { name: "Turn on camera" }),
    );
    expect((await within(tile).findByRole("alert")).textContent).toMatch(
      /blocking the camera/,
    );
  });
});
