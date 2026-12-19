// @vitest-environment jsdom
import { Profiler } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./testkit";
import { Composer } from "./Composer";
import { MockPort } from "../port/mock";
import * as modelmenu from "./modelmenu";
import type { Completion, ModelEntry } from "../port/port";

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
});
