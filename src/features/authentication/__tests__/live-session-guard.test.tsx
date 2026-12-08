import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The session is kept in localStorage, which this test environment lacks.
vi.hoisted(() => {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k), clear: () => data.clear(), key: () => null, length: 0 },
  });
});

import type { SessionUser } from "@/lib/bcms-api/session-user";
import { useSessionStore } from "@/stores/session-store";

import { LiveSessionGuard } from "../components/live-session-guard";

const nav = vi.hoisted(() => ({ pathname: "/talent", replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname, useRouter: () => ({ replace: nav.replace }) }));
vi.mock("sonner", () => ({ toast: { message: vi.fn() } }));

const ADA: SessionUser = {
  id: "live-u1",
  name: "Ada Obi",
  email: "ada@acme.example",
  roleLabel: "HRBP",
  portal: "hr_ld_admin",
  jobTitle: "HRBP",
  avatarUrl: "",
  organisationId: "o1",
  organisationName: "Acme Logistics",
  unreadNotifications: 0,
};

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
  nav.pathname = "/talent";
  nav.replace.mockReset();
  useSessionStore.getState().setLiveUser(ADA);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Live session check", () => {
  it("refreshes the person's details from /auth/me", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ user: { ...ADA, name: "Ada Obi-Eze" } })));
    render(<LiveSessionGuard />);
    await waitFor(() => expect(useSessionStore.getState().user.name).toBe("Ada Obi-Eze"));
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("leaves a Dev role persona in place while signed in, until the real person is put back", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ user: ADA })));
    useSessionStore.getState().setUserId("user-sarah");
    render(<LiveSessionGuard />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(useSessionStore.getState()).toMatchObject({ userId: "user-sarah", devPersona: true, liveUser: null });
    useSessionStore.getState().setLiveUser(ADA);
    expect(useSessionStore.getState()).toMatchObject({ userId: "live-u1", devPersona: false });
  });

  it("still signs out an ended session while a Dev role persona is in use", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({}, { status: 401 })));
    useSessionStore.getState().setUserId("user-sarah");
    render(<LiveSessionGuard />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/login?next=%2Ftalent"));
    expect(useSessionStore.getState().devPersona).toBe(false);
  });

  it("sends the person to sign in when the session has ended", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({}, { status: 401 })));
    render(<LiveSessionGuard />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/login?next=%2Ftalent"));
    expect(useSessionStore.getState().liveUser).toBeNull();
  });

  it("keeps the page when BCMS cannot answer, and skips public pages", async () => {
    const api = vi.fn(async () => Response.json({}, { status: 502 }));
    vi.stubGlobal("fetch", api);
    render(<LiveSessionGuard />);
    await waitFor(() => expect(api).toHaveBeenCalled());
    expect(nav.replace).not.toHaveBeenCalled();
    expect(useSessionStore.getState().liveUser).not.toBeNull();
    api.mockClear();
    nav.pathname = "/apply/abc";
    render(<LiveSessionGuard />);
    expect(api).not.toHaveBeenCalled();
  });
});
