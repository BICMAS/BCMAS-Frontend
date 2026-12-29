import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { pickVoice, voiceGender } from "../components/coaching/coach-voice";
import { ConversationView } from "../components/coaching/conversation-view";
import { mockClient, renderWithAi } from "../testing";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const voice = (name: string, lang = "en-GB", localService = true) =>
  ({ name, lang, localService }) as SpeechSynthesisVoice;

/** What a Mac with Chrome typically offers: the British man's voice comes first. */
const MAC = [
  voice("Daniel"),
  voice("Kate"),
  voice("Samantha", "en-US"),
  voice("Alex", "en-US"),
  voice("Amélie", "fr-CA"),
];

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("Browser voice for the chosen coach", () => {
  it("tells women's and men's voices apart by their names", () => {
    expect(voiceGender(voice("Google UK English Female"))).toBe("female");
    expect(voiceGender(voice("Google UK English Male"))).toBe("male");
    expect(
      voiceGender(
        voice("Microsoft Sonia Online (Natural) - English (United Kingdom)"),
      ),
    ).toBe("female");
    expect(
      voiceGender(
        voice("Microsoft Ryan Online (Natural) - English (United Kingdom)"),
      ),
    ).toBe("male");
    expect(voiceGender(voice("Daniel (Enhanced)"))).toBe("male");
    expect(voiceGender(voice("Samantha"))).toBe("female");
    expect(voiceGender(voice("Bells"))).toBeNull();
  });

  it("prefers a British voice of the coach's gender, then any English one, then any voice", () => {
    expect(pickVoice(MAC, "female")?.name).toBe("Kate");
    expect(pickVoice(MAC, "male")?.name).toBe("Daniel");
    expect(
      pickVoice([voice("Daniel"), voice("Samantha", "en-US")], "female")?.name,
    ).toBe("Samantha");
    // No voice of that gender: the usual British voice.
    expect(
      pickVoice([voice("Daniel"), voice("Bells", "en-US")], "female")?.name,
    ).toBe("Daniel");
    expect(pickVoice(MAC)?.name).toBe("Daniel");
    expect(pickVoice([voice("Amélie", "fr-CA")], "male")?.name).toBe("Amélie");
    expect(pickVoice([], "male")).toBeNull();
  });

  it("speaks Sara's replies in a woman's voice and Jordan's in a man's", async () => {
    const user = userEvent.setup();
    const spoken: { text: string; voice: string | undefined }[] = [];
    class FakeUtterance {
      voice: SpeechSynthesisVoice | null = null;
      rate = 1;
      pitch = 1;
      onstart: (() => void) | null = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public text: string) {}
    }
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
    vi.stubGlobal("speechSynthesis", {
      getVoices: () => MAC,
      cancel: () => {},
      speak: (u: FakeUtterance) =>
        spoken.push({ text: u.text, voice: u.voice?.name }),
    });
    const client = mockClient();
    const started = await client.startConversation({ mode: "performance" });
    renderWithAi(
      <ConversationView conversationId={started.conversation_id} />,
      client,
    );
    await user.click(await screen.findByRole("button", { name: "Voice off" }));

    await user.click(screen.getByRole("radio", { name: "Jordan (male)" }));
    await user.click(
      await screen.findByRole("button", { name: /Listen to Jordan/ }),
    );
    await waitFor(() => expect(spoken.at(-1)?.voice).toBe("Daniel"));

    await user.click(screen.getByRole("radio", { name: "Sara (female)" }));
    await user.click(
      await screen.findByRole("button", { name: /Listen to Sara/ }),
    );
    await waitFor(() => expect(spoken.at(-1)?.voice).toBe("Kate"));
  });
});
