import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WireEvent } from "../port/wire";
import { BACKGROUND_FLUSH_MS, createPacer } from "./deltas";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const ev = (kind: WireEvent["kind"], text = ""): WireEvent => ({ kind, text }) as WireEvent;

function pacer(shown: boolean) {
  const seen: WireEvent[] = [];
  const p = createPacer((e) => seen.push(e));
  p.show(shown);
  return { p, seen };
}

describe("a pane being looked at", () => {
  it("delivers every event the moment it arrives", () => {
    const { p, seen } = pacer(true);
    ["reasoning", "reasoning", "text", "text"].forEach((k) => p.push(ev(k as WireEvent["kind"])));
    expect(seen).toHaveLength(4);
  });
});

describe("a pane nobody is looking at", () => {
  it("holds the deltas that continue a stream and releases them together, in order", () => {
    const { p, seen } = pacer(false);
    p.push(ev("turn_started"));
    p.push(ev("text", "a"));
    expect(seen.map((e) => e.text)).toEqual(["", "a"]);
    for (const c of "bcdef") p.push(ev("text", c));
    expect(seen).toHaveLength(2);
    vi.advanceTimersByTime(BACKGROUND_FLUSH_MS - 1);
    expect(seen).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(seen.map((e) => e.text).join("")).toBe("abcdef");
  });

  it("delivers the first token of each stream at once so the thinking clock stops on time", () => {
    const { p, seen } = pacer(false);
    p.push(ev("turn_started"));
    p.push(ev("reasoning", "r1"));
    p.push(ev("reasoning", "r2"));
    expect(seen.map((e) => e.text)).toEqual(["", "r1"]);
    p.push(ev("text", "t1"));
    expect(seen.map((e) => e.text)).toEqual(["", "r1", "r2", "t1"]);
    p.push(ev("text", "t2"));
    expect(seen).toHaveLength(4);
  });

  it("delivers any other event at once, after whatever it was held behind", () => {
    const { p, seen } = pacer(false);
    p.push(ev("text", "a"));
    p.push(ev("text", "b"));
    p.push(ev("tool_dispatch"));
    expect(seen.map((e) => e.kind)).toEqual(["text", "text", "tool_dispatch"]);
    p.push(ev("text", "c"));
    p.push(ev("text", "d"));
    expect(seen.map((e) => e.text)).toEqual(["a", "b", "", "c"]);
  });

  it("releases everything held when it comes into view, without waiting for the timer", () => {
    const { p, seen } = pacer(false);
    p.push(ev("text", "a"));
    p.push(ev("text", "b"));
    p.push(ev("text", "c"));
    expect(seen).toHaveLength(1);
    p.show(true);
    expect(seen.map((e) => e.text)).toEqual(["a", "b", "c"]);
    vi.advanceTimersByTime(BACKGROUND_FLUSH_MS * 2);
    expect(seen).toHaveLength(3);
  });

  it("drops what it holds when the stream is rebuilt from the record", () => {
    const { p, seen } = pacer(false);
    p.push(ev("text", "a"));
    p.push(ev("text", "b"));
    p.drop();
    vi.advanceTimersByTime(BACKGROUND_FLUSH_MS * 2);
    expect(seen.map((e) => e.text)).toEqual(["a"]);
    p.push(ev("text", "c"));
    p.push(ev("text", "d"));
    expect(seen.map((e) => e.text)).toEqual(["a", "c"]);
  });
});

describe("frame-coalesced visible pane", () => {
  it("delivers the first token immediately, coalesces same-frame deltas, and flushes before non-deltas", () => {
    const seen: WireEvent[] = [];
    const p = createPacer((e) => seen.push(e), BACKGROUND_FLUSH_MS, true);
    p.show(true);
    p.push(ev("text", "a"));
    expect(seen.map((e) => e.text)).toEqual(["a"]);
    p.push(ev("text", "b"));
    p.push(ev("text", "c"));
    expect(seen).toHaveLength(1);
    vi.advanceTimersByTime(20);
    expect(seen.map((e) => e.text)).toEqual(["a", "bc"]);
    p.push(ev("text", "d"));
    p.push(ev("tool_dispatch"));
    expect(seen.map((e) => [e.kind, e.text])).toEqual([["text", "a"], ["text", "bc"], ["text", "d"], ["tool_dispatch", ""]]);
  });

  it("hands off a pending RAF to the background timer when hidden before the frame fires", () => {
    const rafs = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      const id = nextId++;
      rafs.set(id, cb);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      rafs.delete(id);
    });
    try {
      const seen: WireEvent[] = [];
      const p = createPacer((e) => seen.push(e), BACKGROUND_FLUSH_MS, true);
      p.show(true);
      p.push(ev("text", "a"));
      p.push(ev("text", "b"));
      expect(rafs.size).toBe(1);
      // Window hides before RAF fires; RAF is cancelled and background timer takes over.
      p.show(false);
      expect(rafs.size).toBe(0);
      expect(seen.map((e) => e.text)).toEqual(["a"]);
      vi.advanceTimersByTime(BACKGROUND_FLUSH_MS);
      expect(seen.map((e) => e.text)).toEqual(["a", "b"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("coalesces plain tool_progress per tool id while flushing rich and subagent progress immediately", () => {
    const seen: WireEvent[] = [];
    const p = createPacer((e) => seen.push(e), BACKGROUND_FLUSH_MS, true);
    p.show(true);
    const plain = (id: string, output: string): WireEvent =>
      ({ kind: "tool_progress", tool: { id, name: "", output, readOnly: false } }) as WireEvent;
    const subagent = (id: string, output: string): WireEvent =>
      ({ kind: "tool_progress", tool: { id, name: "reasonix.subagent.status", output, readOnly: false, profile: { model: "p/m" } } }) as WireEvent;

    p.push(plain("c1", "line 1\n"));
    expect(seen).toHaveLength(1);
    p.push(plain("c1", "line 2\n"));
    p.push(plain("c1", "line 3\n"));
    expect(seen).toHaveLength(1);
    vi.advanceTimersByTime(20);
    expect(seen).toHaveLength(2);
    expect(seen[1].tool?.output).toBe("line 2\nline 3\n");

    // Different tool ids preserve FIFO order in the frame batch without merging across calls.
    p.push(plain("c1", "a"));
    p.push(plain("c2", "b"));
    p.push(plain("c2", "c"));
    expect(seen).toHaveLength(2);
    // Rich/subagent progress flushes held plain chunks first and delivers immediately.
    p.push(subagent("sub-1", "running"));
    expect(seen.map((e) => [e.tool?.id, e.tool?.name, e.tool?.output])).toEqual([
      ["c1", "", "line 1\n"],
      ["c1", "", "line 2\nline 3\n"],
      ["c1", "", "a"],
      ["c2", "", "bc"],
      ["sub-1", "reasonix.subagent.status", "running"],
    ]);
  });
});
