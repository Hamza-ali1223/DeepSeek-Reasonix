import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import type { Item } from "../state/session";

export interface LiveToolOutput {
  output?: string;
  omitted?: number;
}

export interface LiveToolProgressStore {
  subscribe: (toolId: string, cb: () => void) => () => void;
  get: (toolId: string) => LiveToolOutput | undefined;
  reset: (base: Map<string, Item>) => void;
  sync: (items: Item[], indices: number[]) => void;
}

export function createLiveToolProgressStore(): LiveToolProgressStore {
  let baseline = new Map<string, Item>();
  const values = new Map<string, LiveToolOutput>();
  const listeners = new Map<string, Set<() => void>>();

  const notify = (id: string) => {
    const subs = listeners.get(id);
    if (subs) for (const cb of subs) cb();
  };

  return {
    subscribe(toolId, cb) {
      let subs = listeners.get(toolId);
      if (!subs) listeners.set(toolId, (subs = new Set()));
      subs.add(cb);
      return () => {
        subs!.delete(cb);
        if (subs!.size === 0) listeners.delete(toolId);
      };
    },
    get(toolId) {
      return values.get(toolId);
    },
    reset(base) {
      baseline = base;
      if (values.size > 0) {
        const stale = [...values.keys()];
        values.clear();
        for (const id of stale) notify(id);
      }
    },
    sync(items, indices) {
      if (indices.length === 0 && values.size === 0) return;
      for (const idx of indices) {
        const it = items[idx];
        if (it?.t !== "tool" || !it.running || !it.tool.id) continue;
        const id = it.tool.id;
        if (baseline.get(id) === it) continue;
        const prev = values.get(id);
        if (!prev || prev.output !== it.tool.output || prev.omitted !== it.omitted) {
          values.set(id, { output: it.tool.output, omitted: it.omitted });
          notify(id);
        }
      }
    },
  };
}

export const LiveToolProgressContext = createContext<LiveToolProgressStore | null>(null);

const NOOP = () => {};
const NONE = () => undefined;

// Pushes in-place tool_progress output to the active ToolCard without bumping
// transcript revision or re-rendering blocks.
export function useSyncLiveToolProgress(items: Item[], revision: number): LiveToolProgressStore {
  const store = useMemo(() => createLiveToolProgressStore(), []);
  /* eslint-disable react-hooks/exhaustive-deps */
  const snapshot = useMemo(() => {
    const indices: number[] = [];
    const base = new Map<string, Item>();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.t === "tool" && it.running && it.tool.id) {
        indices.push(i);
        base.set(it.tool.id, it);
      }
    }
    return { indices, base };
  }, [revision, items.length]);
  /* eslint-enable react-hooks/exhaustive-deps */
  useLayoutEffect(() => {
    store.reset(snapshot.base);
  }, [store, snapshot]);
  useLayoutEffect(() => {
    store.sync(items, snapshot.indices);
  }, [store, items, snapshot]);
  return store;
}

export function useLiveToolProgress(toolId: string | undefined): LiveToolOutput | undefined {
  const store = useContext(LiveToolProgressContext);
  const sub = useCallback((cb: () => void) => (toolId && store ? store.subscribe(toolId, cb) : NOOP), [store, toolId]);
  const get = useCallback(() => (toolId && store ? store.get(toolId) : undefined), [store, toolId]);
  return useSyncExternalStore(sub, get, NONE);
}
