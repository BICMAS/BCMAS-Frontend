import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * Merge Tailwind classes with conditional support.
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Async delay for mocked UX flows, so demo screens feel like they talk to a server.
 * Skipped under test: the delay only slows the suite down.
 */
export function sleep(ms: number) {
  if (process.env.NODE_ENV === "test") return Promise.resolve();
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Format a value for display; returns an em dash when empty.
 */
export function emptyFallback(
  value: string | number | null | undefined,
  fallback = "—",
) {
  if (value === null || value === undefined || value === "") {
    return fallback;
  }

  return String(value);
}
