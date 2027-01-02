import { useEffect, useMemo } from "react";
import type { WireEvent } from "../port/wire";
import { usePageVisible } from "./shown";

export const BACKGROUND_FLUSH_MS = 1000;

const DELTAS = new Set<WireEvent["kind"]>(["reasoning", "text"]);

// Matches Go event.streamDelta: plain progress carries only id + output; rich
// or subagent progress carries name/profile/metadata and must flush immediately.
function isPlainToolProgress(ev: WireEvent): boolean {
  if (ev.kind !== "tool_progress") return false;
  const t = ev.tool;
  if (!t?.id || !t.output || t.name || t.readOnly) return false;
  for (const [k, v] of Object.entries(t)) {
    if (k === "id" || k === "output" || k === "name" || k === "readOnly") continue;
    if (v !== undefined && v !== false && v !== "" && v !== 0) return false;
  }
  return true;
}

const isDelta = (ev: WireEvent): boolean => DELTAS.has(ev.kind) || isPlainToolProgress(ev);

export interface Pacer {
  push: (ev: WireEvent) => void;
  flush: () => void;
  show: (shown: boolean) => void;
  drop: () => void;
}

// A pane nobody is looking at still has to learn every event, but not at the
// wire's rate: each delta re-renders the whole pane. Only a delta continuing
// the same stream is held, so the first token of each stream and every other
// kind of event land at once, in order, and stamp the moment they really came.
export function createPacer(deliver: (ev: WireEvent) => void, flushMs = BACKGROUND_FLUSH_MS, frameCoalesce = false): Pacer {
  let held: WireEvent[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let raf: number | undefined;
  let shown = true;
  let last: WireEvent["kind"] | "" = "";

  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
    if (raf !== undefined && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
    raf = undefined;
  };

  const hold = (ev: WireEvent) => {
    if (frameCoalesce && held.length > 0) {
      const prev = held[held.length - 1];
      if (prev.kind === ev.kind && prev.source === ev.source && prev.modelRef === ev.modelRef) {
        if (ev.kind === "tool_progress") {
          if (prev.tool?.id === ev.tool?.id) {
            held[held.length - 1] = {
              ...prev,
              tool: { ...prev.tool!, output: (prev.tool?.output ?? "") + (ev.tool?.output ?? "") },
            };
            return;
          }
        } else {
          held[held.length - 1] = { ...prev, text: (prev.text ?? "") + (ev.text ?? "") };
          return;
        }
      }
    }
    held.push(ev);
  };

  const flush = () => {
    cancel();
    const batch = held;
    held = [];
    batch.forEach(deliver);
  };

  return {
    flush,
    push(ev) {
      const delta = isDelta(ev);
      const continues = delta && ev.kind === last;
      last = delta ? ev.kind : "";
      if (!shown && continues) {
        hold(ev);
        timer ??= setTimeout(flush, flushMs);
        return;
      }
      if (shown && frameCoalesce && continues) {
        hold(ev);
        if (raf === undefined && timer === undefined) {
          if (typeof requestAnimationFrame === "function") raf = requestAnimationFrame(flush);
          else timer = setTimeout(flush, 16);
        }
        return;
      }
      flush();
      deliver(ev);
    },
    show(next) {
      shown = next;
      if (next) flush();
      else if (raf !== undefined) {
        if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
        raf = undefined;
        timer ??= setTimeout(flush, flushMs);
      }
    },
    drop() {
      cancel();
      held = [];
      last = "";
    },
  };
}

type Sink = (ev: WireEvent) => void;

export function useBackgroundDeltas(visible: boolean, state: Sink, trajectory: Sink) {
  const pageVisible = usePageVisible();
  const shown = visible && pageVisible;
  const pacer = useMemo(
    () => createPacer((ev) => {
      state(ev);
      trajectory(ev);
    }, BACKGROUND_FLUSH_MS, true),
    [state, trajectory],
  );
  useEffect(() => pacer.show(shown), [pacer, shown]);
  useEffect(() => pacer.drop, [pacer]);
  return { pacer, shown };
}
