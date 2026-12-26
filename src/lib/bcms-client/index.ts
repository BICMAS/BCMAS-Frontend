/** Browser calls to BCMS through this app's /api/bcms/v1 pass-through. */

export type BcmsFailure = {
  ok: false;
  /** 0 when this app could not be reached. */
  status: number;
  code: string;
  message: string;
  /** Problems by form field, e.g. { employeeCode: "Employee ID is required" }. */
  fields: Record<string, string>;
  details: unknown;
};
export type BcmsReply<T> = { ok: true; data: T } | BcmsFailure;

export const BCMS_V1 = "/api/bcms/v1";

async function failureFrom(response: Response): Promise<BcmsFailure> {
  const body = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string; details?: unknown } } | null;
  const details = body?.error?.details;
  const fields: Record<string, string> = {};
  if (Array.isArray(details)) {
    for (const d of details as { path?: unknown; message?: unknown }[]) {
      if (typeof d?.path === "string" && typeof d.message === "string") fields[d.path] ??= d.message;
    }
  }
  return {
    ok: false,
    status: response.status,
    code: body?.error?.code ?? "ERROR",
    message: body?.error?.message ?? "BCMS could not answer. Try again shortly.",
    fields,
    details,
  };
}

async function request<T>(path: string, init: RequestInit, unreachable: string): Promise<BcmsReply<T>> {
  let response: Response;
  try {
    response = await fetch(`${BCMS_V1}${path}`, { cache: "no-store", ...init });
  } catch {
    return { ok: false, status: 0, code: "UNREACHABLE", message: unreachable, fields: {}, details: null };
  }
  if (!response.ok) return failureFrom(response);
  if (response.status === 204) return { ok: true, data: null as T };
  const data = (await response.json().catch(() => undefined)) as T | undefined;
  return data === undefined
    ? { ok: false, status: 502, code: "ERROR", message: "BCMS sent an answer this app could not read.", fields: {}, details: null }
    : { ok: true, data };
}

export const bcmsGet = <T>(path: string) => request<T>(path, {}, "Could not reach BCMS. Check your connection and try again.");

/** A change. A FormData body goes as it is (files); anything else as JSON. */
export function bcmsSend<T>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<BcmsReply<T>> {
  const content: RequestInit =
    body === undefined ? {} : body instanceof FormData ? { body } : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  return request<T>(path, { method, ...content }, "Could not reach BCMS. Reload the page to see whether the change was saved.");
}

/** `?a=1&b=2` from the values that are set. */
export function query(values: Record<string, string | number | boolean | null | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && value !== undefined && value !== "") params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** Downloads a file BCMS sends (an export or an evidence file). Returns the problem, or null. */
/** A file from BCMS (e.g. a CV), or the reason it could not be had. */
export async function bcmsFile(path: string): Promise<Blob | string> {
  try {
    const response = await fetch(`${BCMS_V1}${path}`, { cache: "no-store" });
    if (!response.ok) return (await failureFrom(response)).message;
    return await response.blob();
  } catch {
    return "Could not get the file. Check your connection and try again.";
  }
}

export async function bcmsDownload(path: string, fileName: string): Promise<string | null> {
  try {
    const response = await fetch(`${BCMS_V1}${path}`, { cache: "no-store" });
    if (!response.ok) return (await failureFrom(response)).message;
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return null;
  } catch {
    return "Could not download the file. Check your connection and try again.";
  }
}

/** The list of problems some refusals carry, e.g. why a profile cannot be submitted. */
export function problemsOf(failure: BcmsFailure): string[] {
  const details = failure.details as { problems?: unknown } | null;
  if (!details || !Array.isArray(details.problems)) return [];
  return details.problems.flatMap((p: unknown) => {
    if (typeof p === "string") return [p];
    const message = (p as { message?: unknown } | null)?.message;
    return typeof message === "string" ? [message] : [];
  });
}
