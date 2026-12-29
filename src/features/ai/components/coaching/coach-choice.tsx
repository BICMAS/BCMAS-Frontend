"use client";

import { useCallback, useSyncExternalStore } from "react";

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

/** Picks the female or male coach; with `label` and `optionLabel`, e.g. the face a role-play character has on video. */
export function CoachPicker({
  coach,
  onChoose,
  label = "Choose your coach",
  optionLabel = (id) => `${COACHES[id].name} (${id})`,
}: {
  coach: CoachId;
  onChoose: (coach: CoachId) => void;
  label?: string;
  optionLabel?: (id: CoachId) => string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <span className="text-sm font-bold text-navy">{label}</span>
      <RadioGroup aria-label={label} value={coach} onValueChange={(value) => onChoose(value as CoachId)} className="flex w-auto flex-wrap gap-4">
        {(Object.keys(COACHES) as CoachId[]).map((id) => (
          <Label key={id} className="cursor-pointer text-sm text-navy">
            <RadioGroupItem value={id} aria-label={optionLabel(id)} />
            {optionLabel(id)}
          </Label>
        ))}
      </RadioGroup>
    </div>
  );
}
