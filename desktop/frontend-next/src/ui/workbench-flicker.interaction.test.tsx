// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import "./testkit";
import { useShowView } from "./showview";
import { cancelSlideAway, slideAway, useOpenSlide } from "./workbench_motion";

const originalStartVT = Object.getOwnPropertyDescriptor(document, "startViewTransition");

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  if (originalStartVT) Object.defineProperty(document, "startViewTransition", originalStartVT);
  else delete (document as unknown as Record<string, unknown>).startViewTransition;
});

describe("workbench toggle and Ctrl+3 / Ctrl+1 flicker regression", () => {
  it("does not trigger startViewTransition when toggling Workbench on the flow tab (Ctrl+3 -> Ctrl+1)", () => {
    const startVT = vi.fn((cb: () => void) => {
      cb();
      return { ready: Promise.resolve(), finished: Promise.resolve() };
    });
    Object.defineProperty(document, "startViewTransition", {
      value: startVT,
      configurable: true,
      writable: true,
    });
    const onManualBrowser = vi.fn();
    const { result } = renderHook(() => useShowView("pane-flicker-1", onManualBrowser));
    expect(result.current[0]).toBe("flow");

    // Simulate Ctrl+3 (open Workbench) then Ctrl+1 (close Workbench) while on flow tab.
    act(() => result.current[1]("browser"));
    act(() => result.current[1]("flow"));
    act(() => result.current[1]("browser"));
    act(() => result.current[1]("flow"));

    expect(onManualBrowser.mock.calls).toEqual([[true], [false], [true], [false]]);
    expect(startVT).toHaveBeenCalledTimes(0);

    // Same-tick tab switch reads canonical paneView(id), not a stale closure.
    act(() => {
      result.current[1]("analysis");
      result.current[1]("browser");
    });
    expect(result.current[0]).toBe("flow");
    expect(startVT).toHaveBeenCalledTimes(2);
  });

  it("holds slideAway with fill forwards and does not fire dismiss when cancelled on reopen", async () => {
    const el = document.createElement("section");
    let rejectAnim!: (err: Error) => void;
    const cancel = vi.fn(() => rejectAnim(new Error("AbortError")));
    const animate = vi.fn(() => ({
      finished: new Promise<void>((_resolve, reject) => { rejectAnim = reject; }),
      cancel,
    }));
    Object.assign(el, {
      animate,
      getAnimations: () => [{ cancel }],
    });

    const then = vi.fn();
    slideAway(el, then);
    expect(animate).toHaveBeenCalledTimes(1);
    const opts = (animate.mock.calls[0] as unknown[])[1] as KeyframeAnimationOptions;
    expect(opts.fill).toBe("forwards");

    // Reopening or cancelling mid-exit must abort without firing then().
    cancelSlideAway(el);
    await act(async () => { await Promise.resolve(); });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(then).not.toHaveBeenCalled();

    // Fresh slideAway that finishes normally still invokes then().
    let resolveAnim!: () => void;
    animate.mockImplementationOnce(() => ({
      finished: new Promise<void>((resolve) => { resolveAnim = resolve; }),
      cancel: vi.fn(),
    }));
    slideAway(el, then);
    await act(async () => resolveAnim());
    expect(then).toHaveBeenCalledTimes(1);

    // Reopening clears any lingering fill animations via useOpenSlide.
    const reopenCancel = vi.fn();
    Object.assign(el, { getAnimations: () => [{ cancel: reopenCancel }] });
    const ref = { current: el };
    const { rerender } = renderHook(({ shown }) => useOpenSlide(ref, shown), {
      initialProps: { shown: false },
    });
    rerender({ shown: true });
    expect(reopenCancel).toHaveBeenCalled();
  });
});
