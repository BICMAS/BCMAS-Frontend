// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({ values: new Map<string, string>() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.values.has(name) ? { value: jar.values.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.values.set(name, value),
    delete: (name: string | { name: string }) => void jar.values.delete(typeof name === "string" ? name : name.name),
  }),
}));

import { POST as forgot } from "@/app/api/auth/forgot-password/route";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { POST as resend } from "@/app/api/auth/mfa/resend/route";
import { POST as verify } from "@/app/api/auth/mfa/verify/route";
import { POST as microsoftStart } from "@/app/api/auth/microsoft/start/route";
import { POST as reset } from "@/app/api/auth/reset-password/route";
import { GET as microsoftCallback } from "@/app/auth/microsoft/callback/route";

import { isPublicPath, safeNextPath } from "./public-paths";

const post = (body: unknown, origin = "http://app") =>
  new Request("http://app/api/auth/x", { method: "POST", headers: { origin, host: "app", "content-type": "application/json" }, body: JSON.stringify(body) });
const SESSION = { accessToken: "secret-token", user: { id: "u1", email: "ada@acme.example", role: "EMPLOYEE" } };

function backend(reply: () => Response) {
  const calls: { url: string; init: RequestInit; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, init, body: init.body ? JSON.parse(String(init.body)) : undefined });
      return reply();
    }),
  );
  return calls;
}

beforeEach(() => {
  jar.values.clear();
  vi.stubEnv("BCMS_API_URL", "https://api.example");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Forgotten password", () => {
  it("asks BCMS for the email, then sets the password with its token", async () => {
    let calls = backend(() => Response.json({ message: "If it exists, we sent it" }));
    expect((await forgot(post({ email: " ada@acme.example " }))).status).toBe(204);
    expect(calls[0]).toMatchObject({ url: "https://api.example/api/v1/auth/forgot-password", body: { email: "ada@acme.example" } });
    calls = backend(() => Response.json({ message: "Password changed" }));
    const done = await reset(post({ token: "reset-token", password: "Strong-Pass-123!" }));
    expect(await done.json()).toEqual({ user: null });
    expect(calls[0]).toMatchObject({ url: "https://api.example/api/v1/auth/reset-password", body: { token: "reset-token", password: "Strong-Pass-123!" } });
  });

  it("refuses other sites", async () => {
    const calls = backend(() => Response.json({}));
    for (const route of [forgot, reset, verify, resend, microsoftStart]) expect((await route(post({}, "https://evil.example"))).status).toBe(403);
    expect(calls).toHaveLength(0);
  });
});

describe("Sign-in with a code", () => {
  it("keeps the MFA token out of the page and swaps it for a session", async () => {
    backend(() => Response.json({ mfaRequired: true, mfaToken: "mfa-secret" }));
    const first = await login(post({ email: "ada@acme.example", password: "p" }));
    expect(await first.json()).toEqual({ mfaRequired: true });
    expect(jar.values.has("bcms_session")).toBe(false);
    const calls = backend(() => Response.json(SESSION));
    const second = await verify(post({ code: "123456" }));
    expect(await second.text()).not.toContain("secret-token");
    expect(calls[0]).toMatchObject({ url: "https://api.example/api/v1/auth/mfa/verify", body: { mfaToken: "mfa-secret", code: "123456" } });
    expect(jar.values.get("bcms_session")).toBe("secret-token");
    expect(jar.values.has("bcms_mfa")).toBe(false);
  });

  it("finishes the sign-in with a backup code, and refuses one that can't be right", async () => {
    jar.values.set("bcms_mfa", "mfa-secret");
    expect((await verify(post({ backupCode: "nope" }))).status).toBe(400);
    const calls = backend(() => Response.json(SESSION));
    const reply = await verify(post({ backupCode: " ab2c-de3f-gh4j " }));
    expect(reply.status).toBe(200);
    expect(calls[0]).toMatchObject({ url: "https://api.example/api/v1/auth/mfa/verify", body: { mfaToken: "mfa-secret", backupCode: "AB2CDE3FGH4J" } });
    expect(calls[0]!.body).not.toHaveProperty("code");
    expect(jar.values.get("bcms_session")).toBe("secret-token");
  });

  it("passes on a wrong code, resends, and says when the sign-in has expired", async () => {
    expect((await verify(post({ code: "123456" }))).status).toBe(401);
    jar.values.set("bcms_mfa", "mfa-secret");
    backend(() => Response.json({ error: { code: "INVALID_CODE", message: "Wrong code" } }, { status: 401 }));
    expect(await (await verify(post({ code: "000000" }))).json()).toMatchObject({ error: { message: "Wrong code" } });
    const calls = backend(() => new Response(null, { status: 204 }));
    expect((await resend(post({}))).status).toBe(204);
    expect(calls[0]).toMatchObject({ url: "https://api.example/api/v1/auth/mfa/resend", body: { mfaToken: "mfa-secret" } });
  });
});

describe("Microsoft sign-in", () => {
  const toMicrosoft = (location: string) => () => new Response(null, { status: 302, headers: { location } });
  const callback = (search: string) => microsoftCallback(new Request(`http://app/auth/microsoft/callback${search}`));

  it("goes to Microsoft and comes back signed in, on the page they wanted", async () => {
    let calls = backend(toMicrosoft("https://login.microsoftonline.com/t/oauth2/v2.0/authorize?state=st1"));
    const start = await microsoftStart(post({ email: "ada@acme.example", next: "/me/growth" }));
    expect(await start.json()).toEqual({ url: "https://login.microsoftonline.com/t/oauth2/v2.0/authorize?state=st1" });
    expect(calls[0]!.url).toBe("https://api.example/api/v1/auth/microsoft/start?email=ada%40acme.example&redirect=true");
    calls = backend(() => Response.json(SESSION));
    const back = await callback("?code=c1&state=st1");
    expect(back.headers.get("location")).toBe("/me/growth");
    expect(calls[0]).toMatchObject({ url: "https://api.example/api/v1/auth/microsoft/callback", body: { code: "c1", state: "st1" } });
    expect(jar.values.get("bcms_session")).toBe("secret-token");
  });

  it("only follows Microsoft's own address", async () => {
    backend(toMicrosoft("https://login.microsoftonline.com.evil.example/?state=s"));
    expect((await microsoftStart(post({ email: "ada@acme.example" }))).status).toBe(502);
  });

  it("refuses a sign-in this browser did not start", async () => {
    const calls = backend(() => Response.json(SESSION));
    expect((await callback("?code=c1&state=other")).headers.get("location")).toBe("/login?microsoft=expired");
    expect((await callback("?error=access_denied")).headers.get("location")).toBe("/login?microsoft=cancelled");
    expect(calls).toHaveLength(0);
  });
});

describe("Signing out", () => {
  it("ends the session in BCMS, and removes the cookie even when BCMS is down", async () => {
    jar.values.set("bcms_session", "secret-token");
    const calls = backend(() => new Response(null, { status: 204 }));
    expect((await logout(post({}))).status).toBe(204);
    expect(calls[0]).toMatchObject({ url: "https://api.example/api/v1/auth/logout", body: { everywhere: false } });
    expect(new Headers(calls[0]!.init.headers).get("authorization")).toBe("Bearer secret-token");
    jar.values.set("bcms_session", "t2");
    backend(() => {
      throw new Error("down");
    });
    expect((await logout(post({}))).status).toBe(204);
    expect(jar.values.has("bcms_session")).toBe(false);
  });
});

describe("Pages", () => {
  it("opens the code page without a session, and only returns to this site", () => {
    expect(isPublicPath("/mfa")).toBe(true);
    expect(isPublicPath("/reset-password")).toBe(true);
    expect(safeNextPath("/me")).toBe("/me");
    for (const bad of ["//evil.example", "/\\evil.example", "/\t/evil.example", "https://evil.example"]) expect(safeNextPath(bad)).toBeNull();
  });
});
