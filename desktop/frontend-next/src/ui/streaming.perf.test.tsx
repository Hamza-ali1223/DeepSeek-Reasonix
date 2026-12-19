// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { advanceCuts, type CutCursor } from "./Markdown";
import { useFind } from "./usefind";
import { initialState, reduce, type Item } from "../state/session";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function freshCursor(): CutCursor {
  return { text: "", scanned: 0, cuts: [], cand: -1, open: false };
}

describe("Markdown advanceCuts incremental scanner", () => {
  it("tracks safe block cuts incrementally across appends, fences, trailing lines, and non-monotonic resets", () => {
    const cur = freshCursor();
    const chunks = [
      "First paragraph",
      "First paragraph\n\n",
      "First paragraph\n\nSecond",
      "First paragraph\n\nSecond\n\n- item 1\n\n- item 2",
      "First paragraph\n\nSecond\n\n- item 1\n\n- item 2\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nAfter fence",
    ];
    for (const md of chunks) {
      const incremental = advanceCuts(md, cur);
      const fromScratch = advanceCuts(md, freshCursor());
      expect(incremental).toEqual(fromScratch);
    }
    // Trailing incomplete line cut does not corrupt cursor when line turns into a continuation.
    const listCur = freshCursor();
    expect(advanceCuts("Intro\n\n-", listCur)).toEqual([7]);
    expect(advanceCuts("Intro\n\n- item", listCur)).toEqual([]);

    // Non-monotonic replacement resets cleanly.
    expect(advanceCuts("Fresh\n\nBody", cur)).toEqual([7]);
  });
});

describe("useFind live-streaming throttle", () => {
  const say = (id: string, text: string): Item => ({ t: "say", id, text, done: false });

  it("throttles item re-indexing while running, searches immediately on query edits and when idle", () => {
    vi.useFakeTimers();
    const setTimeoutSpy = vi.spyOn(window, "setTimeout");
    let items: Item[] = [say("i1", "alpha")];
    let running = true;

    const { result, rerender } = renderHook(() => useFind(items, 1, true, () => {}, 0, undefined, running));
    act(() => result.current.ask("alpha"));
    expect(result.current.total).toBe(1);
    expect(setTimeoutSpy).not.toHaveBeenCalled();

    // Streaming updates while running are throttled to 250ms.
    items = [say("i1", "alpha alpha")];
    rerender();
    expect(result.current.total).toBe(1);
    expect(setTimeoutSpy).toHaveBeenCalledTimes(1);

    items = [say("i1", "alpha alpha alpha")];
    rerender();
    expect(result.current.total).toBe(1);

    act(() => { vi.advanceTimersByTime(250); });
    expect(result.current.total).toBe(3);

    // Query edit while running applies immediately without waiting for throttle.
    items = [say("i1", "alpha beta beta")];
    act(() => result.current.ask("beta"));
    expect(result.current.total).toBe(2);

    // Turning idle updates immediately on item change.
    running = false;
    items = [say("i1", "alpha beta beta beta")];
    rerender();
    expect(result.current.total).toBe(3);
  });
});

describe("session reduce streamed entrance skipping", () => {
  it("records entranceOwed for a new say card and preserves it without rescanning on subsequent deltas", () => {
    const s0 = initialState;
    const s1 = reduce(s0, { kind: "text", text: "Hello" });
    expect(s1.items).toHaveLength(1);
    expect(s1.entranceOwed).toEqual([s1.items[0].id]);
    expect(s1.revision).toBe(s0.revision);

    const s2 = reduce(s1, { kind: "text", text: " world" });
    expect(s2.items).toHaveLength(1);
    expect(s2.entranceOwed).toBe(s1.entranceOwed);
    expect(s2.enteredThrough).toBe(s1.enteredThrough);
    expect(s2.revision).toBe(s1.revision);
  });
});
