import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The session is kept in localStorage, which this test environment lacks.
vi.hoisted(() => {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k), clear: () => data.clear(), key: () => null, length: 0 },
  });
});

import { useSessionStore } from "@/stores/session-store";

import { ActivateAccountForm } from "../components/activate-account-form";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const PASSWORD = "Copper-Kettle-71!";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
  push.mockReset();
  toast.success.mockReset();
  useSessionStore.getState().clearLiveUser();
  window.history.replaceState(null, "", "/set-password");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function choosePassword(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("New Password"), PASSWORD);
  await user.type(screen.getByLabelText("Confirm Password"), PASSWORD);
  await user.click(screen.getByRole("button", { name: "Set Password" }));
}

describe("Set password with the BCMS backend", () => {
  it("takes the token from an invitation link, hides it from the address bar, then asks the person to sign in", async () => {
    window.history.replaceState(null, "", "/set-password?token=invite-123");
    const api = vi.fn(async () => Response.json({ user: null }));
    vi.stubGlobal("fetch", api);
    const user = userEvent.setup();
    render(<ActivateAccountForm />);
    await waitFor(() => expect(window.location.search).toBe(""));
    expect(screen.queryByLabelText("Activation code")).toBeNull();
    await choosePassword(user);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/login"));
    expect(JSON.parse(String((api.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ token: "invite-123", password: PASSWORD });
    expect(toast.success).toHaveBeenCalledWith("Password set. Sign in with your new password.");
  });

  it("asks for the code when there is no link, and shows an expired invitation under it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: "INVALID_TOKEN", message: "This link is invalid or has expired." } }, { status: 400 })));
    const user = userEvent.setup();
    render(<ActivateAccountForm />);
    await user.type(screen.getByLabelText("Activation code"), "K7QM-4TXP-9RWD");
    await choosePassword(user);
    expect(await screen.findByText("This link is invalid or has expired.")).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
  });

  it("opens the person's home page when the backend also signs them in", async () => {
    const ada = { id: "live-u1", name: "Ada Obi", email: "ada@acme.example", roleLabel: "Employee", portal: "employee", jobTitle: "Analyst", avatarUrl: "", organisationId: "o1", organisationName: "Acme", unreadNotifications: 0 };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ user: ada })));
    const user = userEvent.setup();
    render(<ActivateAccountForm />);
    await user.type(screen.getByLabelText("Activation code"), "code");
    await choosePassword(user);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/me"));
    expect(useSessionStore.getState().user.name).toBe("Ada Obi");
  });
});
