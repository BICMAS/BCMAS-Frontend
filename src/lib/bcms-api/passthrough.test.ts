// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { findEndpoint, passToBcms } from "./passthrough";

const ID = "11111111-2222-4333-8444-555555555555";
const CONFIG = { baseUrl: "https://api.example", sessionCookie: "bcms_session", production: true };
const COOKIE = "theme=dark; bcms_session=tok%3D1";

function request(method: string, path: string, { origin = "https://app.example", cookie = COOKIE, body, headers = {} }: { origin?: string | null; cookie?: string; body?: BodyInit; headers?: Record<string, string> } = {}) {
  return new Request(`https://app.example/api/bcms/v1/${path}`, {
    method,
    headers: { host: "app.example", cookie, ...(origin ? { origin } : {}), ...headers },
    ...(body === undefined ? {} : { body, duplex: "half" }),
  } as RequestInit);
}
const pass = (req: Request, reply: () => Response | Promise<Response> = () => Response.json({ ok: true })) => {
  const fetchMock = vi.fn((url: string, init: RequestInit) => {
    void url;
    void init;
    return Promise.resolve(reply());
  });
  const path = new URL(req.url).pathname.replace("/api/bcms/v1/", "").split("/");
  return { response: passToBcms(req, path, CONFIG, fetchMock as unknown as typeof fetch), fetchMock };
};

describe("BCMS pass-through", () => {
  it.each([
    ["DELETE", `organisations/${ID}`],
    ["POST", "users"],
    ["POST", `users/${ID}/resend-invite`],
    ["PATCH", `roles/${ID}`],
    ["POST", `job-roles/${ID}/profile/generate`],
    ["PUT", `job-roles/${ID}/skills/approval`],
    ["POST", "employees/import"],
    ["POST", `employee-changes/${ID}/approve`],
    ["GET", "manager/team/overview"],
    ["POST", `manager/team/members/${ID}/capabilities/verify`],
    ["PUT", "me/capabilities"],
    ["POST", `assessment-cycles/${ID}/release`],
    ["POST", `assessments/${ID}/items/${ID}/disagreement/decision`],
    ["GET", `assessments/${ID}/evidence/${ID}/files/${ID}`],
    ["PUT", `assessment-templates/${ID}/questions/order`],
    ["GET", "avatar/usage"],
    ["POST", `avatar/sessions/${ID}/end`],
  ])("reaches %s %s", (method, path) => expect(findEndpoint(method, path)).not.toBeNull());

  it.each([
    ["GET", "health"],
    ["POST", "auth/login"],
    ["GET", "auth/me"],
    // These have their own routes, which check the Platform Super Admin or keep the token hidden.
    ["GET", "organisations"],
    ["PATCH", `organisations/${ID}`],
    ["POST", "avatar/sessions"],
    ["DELETE", `employees/${ID}`],
    ["GET", `employees/${ID}/../../auth/me`],
    ["GET", "employees/not-an-id"],
  ])("does not reach %s %s", (method, path) => expect(findEndpoint(method, path)).toBeNull());

  it("adds the session's token and keeps the query", async () => {
    const { response, fetchMock } = pass(request("GET", "employees?search=ada&page=2"));
    expect(await (await response).json()).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.example/api/v1/employees?search=ada&page=2");
    expect(init.headers).toMatchObject({ authorization: "Bearer tok=1" });
    // The browser's own cookies are never passed on.
    expect(JSON.stringify(init.headers)).not.toContain("theme");
  });

  it("refuses a change from another site, and anyone signed out, without calling BCMS", async () => {
    const other = pass(request("POST", "users", { origin: "https://evil.example", body: "{}" }));
    expect((await other.response).status).toBe(403);
    const missing = pass(request("DELETE", `roles/${ID}`, { origin: null }));
    expect((await missing.response).status).toBe(403);
    const signedOut = pass(request("GET", "users", { cookie: "theme=dark" }));
    expect((await signedOut.response).status).toBe(401);
    for (const { fetchMock } of [other, missing, signedOut]) expect(fetchMock).not.toHaveBeenCalled();
  });

  it("passes BCMS's refusal on with its details, and hides anything that is not one", async () => {
    const refusal = { error: { code: "PROFILE_INCOMPLETE", message: "Not ready", details: { problems: ["Add at least one skill"] } }, requestId: "r1" };
    const refused = await pass(request("POST", `job-roles/${ID}/profile/submit`), () => Response.json(refusal, { status: 422 })).response;
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({ error: refusal.error });
    const broken = await pass(request("GET", "users"), () => new Response("<h1>stack trace</h1>", { status: 502, headers: { "content-type": "text/html" } })).response;
    expect(broken.status).toBe(502);
    expect(await broken.text()).not.toContain("stack");
  });

  it("answers a deletion with nothing", async () => {
    const reply = await pass(request("DELETE", `organisations/${ID}`), () => new Response(null, { status: 204 })).response;
    expect(reply.status).toBe(204);
  });

  it("always downloads files, never shows them as a page", async () => {
    const reply = await pass(request("GET", `assessments/${ID}/evidence/${ID}/files/${ID}`), () => new Response("x", { headers: { "content-type": "image/svg+xml", "content-disposition": "inline" } })).response;
    expect(reply.headers.get("content-disposition")).toBe("attachment");
    expect(reply.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("streams an upload, but only a form of a known and reasonable size", async () => {
    const headers = { "content-type": "multipart/form-data; boundary=x" };
    const ok = pass(request("POST", `assessments/${ID}/evidence`, { body: "--x--", headers: { ...headers, "content-length": "5" } }));
    expect((await ok.response).status).toBe(200);
    expect(ok.fetchMock.mock.calls[0]![1].headers).toMatchObject({ "content-type": headers["content-type"] });
    const huge = pass(request("POST", `assessments/${ID}/evidence`, { body: "--x--", headers: { ...headers, "content-length": "999999999" } }));
    expect((await huge.response).status).toBe(413);
    const unknown = pass(request("POST", `assessments/${ID}/evidence`, { body: "--x--", headers }));
    expect((await unknown.response).status).toBe(411);
    const json = pass(request("POST", `assessments/${ID}/evidence`, { body: "{}", headers: { "content-type": "application/json", "content-length": "2" } }));
    expect((await json.response).status).toBe(415);
  });

  it("says so when BCMS cannot be reached or is too slow", async () => {
    const down = await pass(request("GET", "users"), () => Promise.reject(new TypeError("fetch failed"))).response;
    expect(down.status).toBe(502);
    const slow = await pass(request("GET", "users"), () => Promise.reject(new DOMException("", "TimeoutError"))).response;
    expect(slow.status).toBe(504);
  });
});

describe("Candidate pages through the pass-through", () => {
  const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789-ab";

  it.each([
    ["GET", `public/careers/acme/vacancies/${ID}`],
    ["POST", `public/careers/acme/vacancies/${ID}/apply`],
    ["GET", `public/assessments/${TOKEN}`],
    ["POST", `public/assessments/${TOKEN}/start`],
    ["POST", `public/assessments/${TOKEN}/submit`],
    ["GET", `public/interviews/${TOKEN}`],
    ["POST", `public/interviews/${TOKEN}/submit`],
    ["POST", "public/cv-bank/withdraw"],
  ])("reaches %s %s", (method, path) => expect(findEndpoint(method, path)?.open).toBe(true));

  it("refuses public paths it does not list", () => {
    expect(findEndpoint("GET", "public/careers/acme/vacancies")).toBeNull();
    expect(findEndpoint("GET", "public/careers/Not_A_Slug")).toBeNull();
    expect(findEndpoint("GET", "public/assessments/short")).toBeNull();
  });

  it("answers a candidate without a session", async () => {
    const { response, fetchMock } = pass(request("GET", `public/assessments/${TOKEN}`, { cookie: "" }));
    expect((await response).status).toBe(200);
    expect(fetchMock.mock.calls[0]![0]).toBe(`https://api.example/api/v1/public/assessments/${TOKEN}`);
  });

  it("never sends the session of whoever is signed in on the browser", async () => {
    const { response, fetchMock } = pass(request("POST", "public/cv-bank/withdraw", { body: JSON.stringify({ token: TOKEN }) }));
    await response;
    expect((fetchMock.mock.calls[0]![1].headers as Record<string, string>).authorization).toBeUndefined();
  });

  it("still refuses a write from another site", async () => {
    const { response } = pass(request("POST", "public/cv-bank/withdraw", { origin: "https://evil.example", cookie: "", body: "{}" }));
    expect((await response).status).toBe(403);
  });
});
