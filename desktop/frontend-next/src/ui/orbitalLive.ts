import { useMemo, useRef } from "react";
import type { Item } from "../state/session";
import { categoryOf } from "./icons";

export type OrbitalState = "idle" | "thinking" | "write" | "bash" | "mcp" | "waiting";

export interface OrbitalLive {
  state: OrbitalState;
  activeSayId?: string;
}

const IDLE: OrbitalLive = { state: "idle" };

export function deriveOrbitalLive(items: readonly Item[], running: boolean, blocked: boolean): OrbitalLive {
  if (!running) return IDLE;
  let activeSayId: string | undefined;
  let state: OrbitalState = blocked ? "waiting" : "thinking";
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.t === "user") break;
    if (it.t === "say") activeSayId = it.id;
    if (!blocked && state === "thinking" && it.t === "tool" && it.running) {
      const cat = categoryOf(it.tool.resolvedName || it.tool.name);
      if (cat === "write") state = "write";
      else if (cat === "bash") state = "bash";
      else if (cat === "mcp" || cat === "deleg") state = "mcp";
    }
  }
  return { state, activeSayId };
}

// Keep the previous object identity while state and activeSayId match so
// streamed token deltas do not re-render unaffected blocks or cards.
export function useOrbitalLive(items: readonly Item[], running: boolean, blocked: boolean, revision?: number): OrbitalLive {
  /* eslint-disable react-hooks/exhaustive-deps */
  const next = useMemo(() => deriveOrbitalLive(items, running, blocked), [revision !== undefined ? revision : items, items.length, running, blocked]);
  /* eslint-enable react-hooks/exhaustive-deps */
  const kept = useRef<OrbitalLive>(IDLE);
  if (kept.current.state !== next.state || kept.current.activeSayId !== next.activeSayId) {
    kept.current = next;
  }
  return kept.current;
}
