// @vitest-environment jsdom
import { Profiler, useRef } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./testkit";
import { Composer } from "./Composer";
import { ChipMirror } from "./ChipMirror";
import { useFitHeight } from "./fitHeight";
import { sameComposerStatus } from "./composerStatus";
import { MockPort } from "../port/mock";
import * as modelmenu from "./modelmenu";
import type { Completion, ModelEntry } from "../port/port";
import type { SkillChip } from "./skillchips";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const MODELS: ModelEntry[] = [
  { ref: "p/model-a", provider: "p", model: "model-a", displayName: "Model A" },
  { ref: "p/model-b", provider: "p", model: "model-b", displayName: "Model B" },
];

describe("composer keystroke efficiency", () => {
  it("commits once per keystroke and does not rebuild modelMenu while typing prose", async () => {
    const port = new MockPort();
    const st = { ...(await port.status()), modelRef: "p/model-a", effort: "medium", running: false };
    vi.spyOn(port, "models").mockResolvedValue(MODELS);
    const menuSpy = vi.spyOn(modelmenu, "modelMenu");
    let commits = 0;

    render(
      <Profiler id="composer" onRender={() => { commits++; }}>
        <Composer
          port={port}
          status={st}
          running={false}
          onSubmit={vi.fn(async () => true)}
          onChanged={vi.fn()}
          onError={vi.fn()}
        />
      </Profiler>,
    );

    const box = await screen.findByRole("combobox");
    await screen.findByRole("button", { name: /model-a/ });

    commits = 0;
    menuSpy.mockClear();

    const sample = "hello world";
    for (let i = 1; i <= sample.length; i++) {
      fireEvent.change(box, { target: { value: sample.slice(0, i), selectionStart: i } });
    }

    expect(commits).toBe(sample.length);
    expect(menuSpy).not.toHaveBeenCalled();
  });

  it("opens slash completion immediately and debounces rapid refinement keystrokes", async () => {
    const port = new MockPort();
    const st = { ...(await port.status()), modelRef: "p/model-a", effort: "medium", running: false };
    vi.useFakeTimers();
    vi.spyOn(port, "models").mockResolvedValue(MODELS);
    const complete = vi.spyOn(port, "complete").mockImplementation(async (line: string): Promise<Completion> => ({
      kind: "slash",
      from: 0,
      to: line.length,
      query: line,
      items: [{ label: "/review", insert: "/review", kind: "subagent" }],
    }));

    render(
      <Composer
        port={port}
        status={st}
        running={false}
        onSubmit={vi.fn(async () => true)}
        onChanged={vi.fn()}
        onError={vi.fn()}
      />,
    );

    const box = screen.getByRole("combobox");
    fireEvent.change(box, { target: { value: "/", selectionStart: 1 } });
    await act(async () => {});
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenLastCalledWith("/", 1, expect.any(AbortSignal));

    fireEvent.change(box, { target: { value: "/r", selectionStart: 2 } });
    fireEvent.change(box, { target: { value: "/re", selectionStart: 3 } });
    fireEvent.change(box, { target: { value: "/rev", selectionStart: 4 } });
    expect(complete).toHaveBeenCalledTimes(1);

    await act(async () => { vi.advanceTimersByTime(60); });
    expect(complete).toHaveBeenCalledTimes(2);
    expect(complete).toHaveBeenLastCalledWith("/rev", 4, expect.any(AbortSignal));
  });

  it("debounces refinement keystrokes even when a trigger token returned empty results", async () => {
    const port = new MockPort();
    const st = { ...(await port.status()), modelRef: "p/model-a", effort: "medium", running: false };
    vi.useFakeTimers();
    vi.spyOn(port, "models").mockResolvedValue(MODELS);
    const complete = vi.spyOn(port, "complete").mockResolvedValue({ kind: "", from: 0, to: 0, items: [] });

    render(
      <Composer
        port={port}
        status={st}
        running={false}
        onSubmit={vi.fn(async () => true)}
        onChanged={vi.fn()}
        onError={vi.fn()}
      />,
    );

    const box = screen.getByRole("combobox");
    fireEvent.change(box, { target: { value: "@", selectionStart: 1 } });
    await act(async () => {});
    expect(complete).toHaveBeenCalledTimes(1);

    fireEvent.change(box, { target: { value: "@n", selectionStart: 2 } });
    fireEvent.change(box, { target: { value: "@no", selectionStart: 3 } });
    fireEvent.change(box, { target: { value: "@non", selectionStart: 4 } });
    expect(complete).toHaveBeenCalledTimes(1);

    await act(async () => { vi.advanceTimersByTime(60); });
    expect(complete).toHaveBeenCalledTimes(2);
    expect(complete).toHaveBeenLastCalledWith("@non", 4, expect.any(AbortSignal));
  });

  it("re-applies --travel on a newly mounted ChipMirror after chips clear and return", () => {
    const chip: SkillChip = { at: 0, name: "review", kind: "subagent" };
    function Harness({ chips }: { chips: SkillChip[] }) {
      const box = useRef<HTMLTextAreaElement>(null);
      return (
        <div>
          <textarea ref={box} defaultValue="/review " />
          <ChipMirror box={box} text="/review " chips={chips} />
        </div>
      );
    }
    const { container, rerender } = render(<Harness chips={[]} />);
    const ta = container.querySelector("textarea")!;
    Object.defineProperty(ta, "scrollHeight", { configurable: true, value: 120 });
    Object.defineProperty(ta, "clientHeight", { configurable: true, value: 80 });

    rerender(<Harness chips={[chip]} />);
    expect(container.querySelector<HTMLElement>(".chipmirror")?.style.getPropertyValue("--travel")).toBe("40px");

    rerender(<Harness chips={[]} />);
    expect(container.querySelector(".chipmirror")).toBeNull();

    rerender(<Harness chips={[chip]} />);
    expect(container.querySelector<HTMLElement>(".chipmirror")?.style.getPropertyValue("--travel")).toBe("40px");
  });

  it("avoids ResizeObserver churn and skips auto-reflow on forward growth and overflowing backspace", () => {
    let created = 0;
    let disconnected = 0;
    class FakeResizeObserver {
      constructor() { created++; }
      observe() {}
      disconnect() { disconnected++; }
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);

    let scrollH = 44;
    let clientH = 44;
    const heights: string[] = [];

    function Harness({ text }: { text: string }) {
      const box = useRef<HTMLTextAreaElement>(null);
      useFitHeight(box, text);
      return <textarea ref={box} value={text} readOnly />;
    }

    const { container, rerender } = render(<Harness text="a" />);
    const ta = container.querySelector("textarea")!;
    Object.defineProperty(ta, "scrollHeight", { configurable: true, get: () => scrollH });
    Object.defineProperty(ta, "clientHeight", { configurable: true, get: () => clientH });
    const origDesc = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, "height");
    Object.defineProperty(ta.style, "height", {
      configurable: true,
      get: () => origDesc?.get?.call(ta.style) ?? "",
      set: (v: string) => {
        heights.push(v);
        origDesc?.set?.call(ta.style, v);
      },
    });

    // Forward typing: grows without height="auto" reset or ResizeObserver churn.
    scrollH = 66;
    rerender(<Harness text="ab" />);
    scrollH = 88;
    rerender(<Harness text="abc" />);
    expect(heights).not.toContain("auto");
    expect(created).toBe(1);
    expect(disconnected).toBe(0);

    // Backspace while overflowing CSS max-height: skips height="auto".
    heights.length = 0;
    scrollH = 300;
    clientH = 200;
    rerender(<Harness text="ab" />);
    expect(heights).not.toContain("auto");

    // Backspace once below max-height: resets height="auto" to shrink cleanly.
    scrollH = 66;
    clientH = 200;
    rerender(<Harness text="a" />);
    expect(heights).toContain("auto");
    expect(created).toBe(1);
    expect(disconnected).toBe(0);
    vi.unstubAllGlobals();
  });

  it("ignores usage, cost, and job churn in sameComposerStatus while detecting composer-visible changes", async () => {
    const port = new MockPort();
    const base = await port.status();
    const usageMoved = {
      ...base,
      used: base.used + 5000,
      cacheHit: base.cacheHit + 4000,
      cacheMiss: base.cacheMiss + 200,
      sessionUsage: { requests: 3, promptTokens: 5000, completionTokens: 900, cacheHit: 4000, cacheMiss: 200, totalTokens: 5900, workMs: 0, sources: [] },
      jobs: [{ id: "j1", kind: "bash", label: "test", status: "running", startedAt: 1 }],
    };
    expect(sameComposerStatus(base, usageMoved)).toBe(true);
    expect(sameComposerStatus(base, { ...base, modelRef: "p/other" })).toBe(false);
    expect(sameComposerStatus(base, { ...base, plan: !base.plan })).toBe(false);
    expect(sameComposerStatus(base, { ...base, toolApprovalMode: "yolo" })).toBe(false);
    expect(sameComposerStatus(base, { ...base, toolDeliveryLocked: true })).toBe(false);
    expect(sameComposerStatus(base, { ...base, running: !base.running })).toBe(false);
  });
});
