import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { micErrorMessage } from "../components/coaching/coach-voice";
import { ChatComposer } from "../components/shared/chat";

/** A stand-in for the browser's speech recognition; the last one started is kept for the test to drive. */
class FakeRecognition {
  static last: FakeRecognition | null = null;
  static failStart = false;
  lang = "";
  interimResults = false;
  continuous = false;
  onresult: ((event: unknown) => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { error?: string }) => void) | null = null;
  start() {
    if (FakeRecognition.failStart) throw new Error("InvalidStateError");
    FakeRecognition.last = this;
  }
  stop() {
    this.onend?.();
  }
}

beforeEach(() => {
  FakeRecognition.last = null;
  FakeRecognition.failStart = false;
  vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Microphone errors", () => {
  it("names the cause for each of the browser's error codes", () => {
    expect(micErrorMessage("not-allowed")).toMatch(
      /Microphone access is blocked/,
    );
    expect(micErrorMessage("service-not-allowed")).toMatch(
      /speech service is turned off/,
    );
    expect(micErrorMessage("audio-capture")).toMatch(/No microphone was found/);
    expect(micErrorMessage("no-speech")).toMatch(/No speech was heard/);
    expect(micErrorMessage("network")).toMatch(/could not be reached/);
    expect(micErrorMessage("language-not-supported")).toMatch(/this language/);
    expect(micErrorMessage("something-new")).toMatch(/stopped unexpectedly/);
    // Stopped on purpose: nothing to say.
    expect(micErrorMessage("aborted")).toBeNull();
  });

  it("shows why the microphone failed, and clears it when it is started again", async () => {
    render(<ChatComposer onSend={() => {}} voiceInput />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Speak your reply" }),
    );
    expect(screen.getByRole("button", { name: "Stop speaking" })).toBeTruthy();

    act(() => FakeRecognition.last!.onerror!({ error: "not-allowed" }));
    expect(screen.getByRole("alert").textContent).toMatch(
      /Microphone access is blocked/,
    );
    expect(
      screen.getByRole("button", { name: "Speak your reply" }),
    ).toBeTruthy();

    await userEvent.click(
      screen.getByRole("button", { name: "Speak your reply" }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    act(() =>
      FakeRecognition.last!.onresult!({
        resultIndex: 0,
        results: [{ isFinal: true, 0: { transcript: " I lead a team " } }],
      }),
    );
    expect(
      (screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement)
        .value,
    ).toBe("I lead a team");
  });

  it("says nothing when the person stops it on purpose", async () => {
    render(<ChatComposer onSend={() => {}} voiceInput />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Speak your reply" }),
    );
    act(() => FakeRecognition.last!.onerror!({ error: "aborted" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reports a microphone that will not start", async () => {
    FakeRecognition.failStart = true;
    render(<ChatComposer onSend={() => {}} voiceInput />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Speak your reply" }),
    );
    expect(screen.getByRole("alert").textContent).toMatch(
      /stopped unexpectedly/,
    );
    expect(
      screen.getByRole("button", { name: "Speak your reply" }),
    ).toBeTruthy();
  });
});
