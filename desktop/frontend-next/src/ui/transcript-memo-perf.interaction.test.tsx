// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import "./testkit";
import { useRate } from "./num";
import { useHistoryPages } from "./useHistoryPages";
import type { AgentPort } from "../port/port";
import { WINDOW_MS, type Sample } from "../port/tokens";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("long-chat memo stability and streaming throttle (Issue #139)", () => {
  it("keeps useHistoryPages paging reference stable across unrelated parent re-renders", () => {
    const port = {} as AgentPort;
    const dispatch = vi.fn();
    let pagingChanges = 0;
    const { result, rerender } = renderHook(() => useHistoryPages(port, dispatch));
    let prev: unknown = result.current.paging;
    for (let i = 0; i < 20; i++) {
      rerender();
      if (result.current.paging !== prev) {
        pagingChanges++;
        prev = result.current.paging;
      }
    }
    expect(pagingChanges).toBe(0);
  });

  it("throttles useRate updates during rapid 60fps streaming deltas and drops cleanly to 0", () => {
    vi.useFakeTimers();
    let now = 10_000;
    vi.setSystemTime(now);
    const samples: Sample[] = [{ t: now, n: 10 }];
    const { result, rerender } = renderHook(
      ({ win, on }) => useRate(win, on),
      { initialProps: { win: samples, on: true } },
    );

    let rateChanges = 0;
    let lastRate = result.current;
    for (let i = 1; i <= 20; i++) {
      now += 16;
      const next = [...samples, ...Array.from({ length: i }, (_, k) => ({ t: 10_000 + (k + 1) * 16, n: 10 + (k % 5) }))];
      act(() => {
        vi.advanceTimersByTime(16);
        rerender({ win: next, on: true });
      });
      if (result.current !== lastRate) {
        rateChanges++;
        lastRate = result.current;
      }
    }
    expect(result.current).toBeGreaterThan(0);
    expect(rateChanges).toBeGreaterThanOrEqual(1);
    expect(rateChanges).toBeLessThanOrEqual(2);

    act(() => { vi.advanceTimersByTime(WINDOW_MS + 100); });
    expect(result.current).toBe(0);
  });
});
