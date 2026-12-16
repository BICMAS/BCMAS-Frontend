import { vi } from "vitest";

import { findEndpoint } from "@/lib/bcms-api/passthrough";

export type Call = { method: string; path: string; body: unknown };
type Answer = unknown | ((call: Call) => unknown);

export const refuse = (status: number, code: string, message: string, details?: unknown) =>
  Response.json({ error: { code, message, ...(details ? { details } : {}) } }, { status });

/**
 * Stands in for /api/bcms/v1 in screen tests. Keys are "METHOD /path" without the query. A path the real
 * pass-through would refuse fails the test, so a screen cannot call an endpoint that does not exist.
 */
export function fakeBcms(answers: Record<string, Answer>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const path = url.replace("/api/bcms/v1", "");
      const bare = path.split("?")[0]!;
      if (!findEndpoint(method, bare.slice(1))) throw new Error(`Not an allowed BCMS endpoint: ${method} ${bare}`);
      const call = { method, path, body: init?.body instanceof FormData ? init.body : init?.body ? JSON.parse(String(init.body)) : undefined };
      calls.push(call);
      const key = `${method} ${bare}`;
      if (!(key in answers)) return refuse(404, "NOT_FOUND", `No answer for ${key}`);
      const answer = answers[key];
      const value = typeof answer === "function" ? answer(call) : answer;
      return value instanceof Response ? value : Response.json(value);
    }),
  );
  return { calls, sent: (method: string, path: string) => calls.filter((c) => c.method === method && c.path.split("?")[0] === path) };
}
