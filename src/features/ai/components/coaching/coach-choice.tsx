"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

import { COACHES, type CoachId } from "./coach-avatar";

/** The employee's coach (female or male), remembered in this browser. */
const COACH_PREF_KEY = "bcms-coach";
const DEFAULT_COACH: CoachId = "female";

/** Fallback when storage is unavailable: the choice still works for this page. */
let memoryPref: CoachId = DEFAULT_COACH;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function readCoach(): CoachId {
  try {
    const stored = window.localStorage.getItem(COACH_PREF_KEY);
    return stored === "female" || stored === "male" ? stored : memoryPref;
  } catch {
    return memoryPref;
  }
}

function writeCoach(coach: CoachId) {
  memoryPref = coach;
  try {
    window.localStorage.setItem(COACH_PREF_KEY, coach);
  } catch {
    /* Storage unavailable: memoryPref keeps the choice for this page. */
  }
  listeners.forEach((listener) => listener());
}

/** The remembered coach and a way to change it. */
export function useCoachPreference() {
  const coach = useSyncExternalStore(subscribe, readCoach, () => DEFAULT_COACH);
  const choose = useCallback((next: CoachId) => writeCoach(next), []);
  return { coach, choose };
}

/** Whether the server has both a female and a male coach set up. */
export function useCoachChoiceOffered() {
  const [offered, setOffered] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/avatar/session")
      .then((r) => (r.ok ? (r.json() as Promise<{ coachChoice?: boolean }>) : null))
      .then((body) => {
        if (!cancelled) setOffered(body?.coachChoice === true);
      })
      .catch(() => {
        /* Not available: there is one coach. */
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return offered;
}

export function CoachPicker({ coach, onChoose }: { coach: CoachId; onChoose: (coach: CoachId) => void }) {
  return (
    <RadioGroup aria-label="Choose your coach" value={coach} onValueChange={(value) => onChoose(value as CoachId)} className="flex w-auto flex-wrap gap-4">
      {(Object.keys(COACHES) as CoachId[]).map((id) => (
        <Label key={id} className="cursor-pointer text-sm text-navy">
          <RadioGroupItem value={id} aria-label={`${COACHES[id].name} (${id})`} />
          {COACHES[id].name} ({id})
        </Label>
      ))}
    </RadioGroup>
  );
}
