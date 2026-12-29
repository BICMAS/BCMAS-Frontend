import { cn } from "@/lib/utils";

/** Why the microphone stopped, announced to screen readers; nothing when it is working. */
export function MicError({
  error,
  className,
}: {
  error: string | null;
  className?: string;
}) {
  if (!error) return null;
  return (
    <p role="alert" className={cn("text-xs text-red-600", className)}>
      {error}
    </p>
  );
}
