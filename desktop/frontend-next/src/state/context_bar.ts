import { useSyncExternalStore } from "react";

// How the context reading under the composer is drawn. A choice about this
// screen, so it stays on this machine like the ones in prefs.ts.
const KEY = "rx-context-bar";

export const CONTEXT_BARS = [
  "folds", "ruler", "folded-ruler", "coloured-ruler", "layers", "sheets", "lines", "beads", "corner", "circle",
  "tape", "nib", "dominoes", "stitches", "spring", "spirit-level", "smoked-glass",
] as const;
export type ContextBar = (typeof CONTEXT_BARS)[number];

const known = (raw: string | null): raw is ContextBar => (CONTEXT_BARS as readonly (string | null)[]).includes(raw);
const listeners = new Set<() => void>();
// Set only while storage refuses the write, so the choice still holds here.
let unsaved: ContextBar | null = null;

export function contextBar(): ContextBar {
  if (unsaved) return unsaved;
  try {
    const raw = localStorage.getItem(KEY);
    return known(raw) ? raw : "folds";
  } catch {
    return "folds";
  }
}

export function setContextBar(next: ContextBar): void {
  try {
    localStorage.setItem(KEY, next);
    unsaved = null;
  } catch {
    unsaved = next;
  }
  listeners.forEach((fn) => fn());
}

export function onContextBarChange(fn: () => void): () => void {
  listeners.add(fn);
  const storage = (event: StorageEvent) => {
    if (event.key === KEY || event.key === null) fn();
  };
  window.addEventListener("storage", storage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", storage);
  };
}

export const useContextBar = (): ContextBar => useSyncExternalStore(onContextBarChange, contextBar, contextBar);
