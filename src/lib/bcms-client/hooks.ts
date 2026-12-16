"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { useSessionStore } from "@/stores/session-store";

import { bcmsGet, problemsOf, type BcmsFailure, type BcmsReply } from "./index";

export type BcmsResource<T> = {
  data: T | null;
  error: BcmsFailure | null;
  loading: boolean;
  reload: () => void;
  /** Shows what a change returned, without asking again. */
  setData: (data: T) => void;
};

const basePath = (path: string | null | undefined) => path?.split("?")[0];

/** Reads one BCMS path. Null reads nothing. Changing only the filters keeps the old rows until the new ones arrive. */
export function useBcms<T>(path: string | null): BcmsResource<T> {
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<{ path: string; version: number; data: T | null; error: BcmsFailure | null } | null>(null);

  useEffect(() => {
    if (path === null) return;
    let current = true;
    void bcmsGet<T>(path).then((reply) => {
      if (!current) return;
      setState(reply.ok ? { path, version, data: reply.data, error: null } : { path, version, data: null, error: reply });
    });
    return () => {
      current = false;
    };
  }, [path, version]);

  const related = path !== null && state !== null && basePath(state.path) === basePath(path) ? state : null;
  const settled = related !== null && related.path === path && related.version === version;
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const setData = useCallback(
    (data: T) => {
      if (path !== null) setState({ path, version, data, error: null });
    },
    [path, version],
  );
  return { data: related?.data ?? null, error: settled ? related.error : null, loading: path !== null && !settled, reload, setData };
}

/** Runs one change at a time: shows its message or its problem. Returns the reply. */
export function useBcmsAction() {
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T>(action: () => Promise<BcmsReply<T>>, success?: string | ((data: T) => string)): Promise<BcmsReply<T>> => {
    setBusy(true);
    try {
      const reply = await action();
      if (reply.ok) {
        if (success) toast.success(typeof success === "string" ? success : success(reply.data));
      } else {
        const problems = problemsOf(reply);
        toast.error(reply.message, problems.length ? { description: problems.join(" ") } : undefined);
      }
      return reply;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, run };
}

/**
 * Whether the signed-in person's access role includes a permission. Only hides buttons: BCMS checks
 * again on every call. True when BCMS did not say, so nothing is hidden by mistake.
 */
export function useCan(permission: string): boolean {
  return useSessionStore((s) => s.liveUser?.permissions?.includes(permission) ?? true);
}

/** The value once it has stopped changing for a moment, so typing does not send a request per letter. */
export function useDebounced<T>(value: T, ms = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}
