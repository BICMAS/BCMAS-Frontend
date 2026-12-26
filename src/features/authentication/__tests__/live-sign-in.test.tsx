import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ push: vi.fn(), hard: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: nav.push }) }));
vi.mock("@/lib/hard-navigate", () => ({ hardNavigate: nav.hard }));

import { ForgotPasswordForm, LoginForm, MfaForm } from "@/features/authentication";

const reply = (body: unknown, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => (status === 204 ? new Response(null, { status }) : Response.json(body, { status }))));

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
  nav.push.mockReset();
  nav.hard.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Live sign-in screens", () => {
  it("asks for a code when BCMS requires one", async () => {
    reply({ mfaRequired: true });
    render(<LoginForm />);
    await userEvent.type(screen.getByLabelText(/email/i), "ada@acme.example");
    await userEvent.type(screen.getByLabelText("Password"), "secret");
    await userEvent.click(screen.getByRole("button", { name: "Sign In" }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/mfa"));
  });

  it("needs an email before going to Microsoft", async () => {
    reply({ url: "https://login.microsoftonline.com/x" });
    render(<LoginForm />);
    const button = screen.getByRole("button", { name: "Sign in with Microsoft" });
    await userEvent.click(button);
    expect(await screen.findByText("Work email is required")).toBeTruthy();
    expect(nav.hard).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText(/email/i), "ada@acme.example");
    await userEvent.click(button);
    await waitFor(() => expect(nav.hard).toHaveBeenCalledWith("https://login.microsoftonline.com/x"));
  });

  it("does not show the sample code on the live code page", () => {
    render(<MfaForm />);
    expect(screen.queryByText(/Demo code/)).toBeNull();
  });

  it("signs in with a backup code instead of the emailed code", async () => {
    const user = {
      id: "live-u1",
      name: "Ada Obi",
      email: "ada@acme.example",
      roleLabel: "Employee",
      portal: "employee",
      jobTitle: "",
      avatarUrl: "",
      organisationId: "org-1",
      organisationName: "Acme Ltd",
      permissions: [],
      unreadNotifications: 0,
    };
    const fetchMock = vi.fn(async () => Response.json({ user }));
    vi.stubGlobal("fetch", fetchMock);
    render(<MfaForm />);
    await userEvent.click(screen.getByRole("button", { name: "Use a backup recovery code" }));
    const input = screen.getByLabelText("Backup code");
    await userEvent.type(input, "abc");
    await userEvent.click(screen.getByRole("button", { name: "Verify & Continue" }));
    expect(await screen.findByText(/A backup code is 12 letters and numbers/)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    await userEvent.clear(input);
    await userEvent.type(input, "ab2c-de3f-gh4j");
    await userEvent.click(screen.getByRole("button", { name: "Verify & Continue" }));
    await waitFor(() => expect(nav.hard).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/auth/mfa/verify");
    expect(JSON.parse(String(init.body))).toEqual({ backupCode: "ab2c-de3f-gh4j" });
  });

  it("sends the reset email, then takes its code", async () => {
    reply(null, 204);
    render(<ForgotPasswordForm />);
    await userEvent.type(screen.getByLabelText(/email/i), "ada@acme.example");
    await userEvent.click(screen.getByRole("button", { name: "Send link" }));
    expect(await screen.findByLabelText("Code from your email")).toBeTruthy();
    expect(screen.queryByText(/Sample data/)).toBeNull();
  });
});
