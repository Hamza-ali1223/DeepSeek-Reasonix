// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import "./testkit";
import { useRate } from "./num";
import { useHistoryPages } from "./useHistoryPages";
import { Transcript } from "./Transcript";
import { Pane } from "./Pane";
import { MockPort } from "../port/mock";
import { initialState, reduce, type SessionEvent } from "../state/session";
import type { AgentPort, HistoryMessage, SessionStatus } from "../port/port";
import type { WireEvent } from "../port/wire";
import { WINDOW_MS, type Sample } from "../port/tokens";
import * as useDraftMod from "./useDraft";
import * as turnrowsMod from "./turnrows";
import * as workbenchFilesMod from "./useWorkbenchFiles";
import * as checkpointsMod from "../state/checkpoints";
import * as compactionMod from "./compactionfold";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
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

  it("streams live tool_progress into the active ToolCard with zero block rebuilds when revision is unchanged", () => {
    const noop = async () => undefined as never;
    const stable = {
      entering: [] as string[],
      onEntered: () => {},
      waiting: {},
      scroll: { current: null },
      onExtInvoke: () => {},
      checkpoints: new Map(),
      onOpenProject: () => {},
      onKeepHere: () => {},
      takeovers: {},
    };
    let s = reduce(initialState, { kind: "turn_started", msgIndex: 1 } as SessionEvent);
    s = reduce(s, { kind: "tool_dispatch", tool: { id: "c1", name: "bash", args: '{"command":"flutter test"}', readOnly: false } } as SessionEvent);
    const rev = s.revision;
    const view = (state: typeof s) => (
      <Transcript items={state.items} revision={state.revision} {...stable} hidden={false} focus={null}
        onApprove={noop} onFullAccess={noop} onPlan={noop} onAnswer={noop} onForget={noop} onExtSubmit={noop}
        onPrepareRewind={noop} onCommitRewind={noop} onPrepareFileRevert={noop} onCommitFileRevert={noop} needsProject={false} />
    );

    const blockSpy = vi.spyOn(turnrowsMod, "transcriptRows");
    const { container, rerender } = render(view(s));
    blockSpy.mockClear();

    s = reduce(s, { kind: "tool_progress", tool: { id: "c1", name: "", output: "00:01 +1: passing\n", readOnly: false } } as SessionEvent);
    expect(s.revision).toBe(rev);
    rerender(view(s));
    expect(container.textContent).toContain("00:01 +1: passing");
    expect(blockSpy).not.toHaveBeenCalled();

    s = reduce(s, { kind: "tool_progress", tool: { id: "c1", name: "", output: "00:02 +2: still passing\n", readOnly: false } } as SessionEvent);
    rerender(view(s));
    expect(container.textContent).toContain("00:02 +2: still passing");
    expect(blockSpy).not.toHaveBeenCalled();
  });

  it("isolates Composer, settled blocks, closed WorkbenchPanel, and O(items) scans during live streaming", async () => {
    class StreamPort extends MockPort {
      sinks = new Set<(ev: WireEvent) => void>();
      liveStatus: SessionStatus;
      msgs: HistoryMessage[];
      constructor() {
        super();
        this.msgs = Array.from({ length: 60 }, (_, i): HistoryMessage[] => [
          { role: "user", content: `turn ${i}` },
          { role: "assistant", content: `reply ${i}` },
        ]).flat();
        this.liveStatus = {
          label: "test-model",
          running: false,
          plan: false,
          preset: "balanced",
          effort: "auto",
          modelRef: "p/test-model",
          toolApprovalMode: "ask",
          autoApproveTools: false,
          bypass: false,
          goal: "",
          goalStatus: "stopped",
          cwd: "/repo",
          workspaceRoot: "/repo",
          sessionPath: "/repo/session.jsonl",
          used: 10_000,
          window: 200_000,
          cacheHit: 8_000,
          cacheMiss: 500,
        };
      }
      override async history(): Promise<HistoryMessage[]> { return this.msgs; }
      historyPage = undefined as never;
      override async status(): Promise<SessionStatus> { return { ...this.liveStatus }; }
      override subscribe(onEvent: (ev: WireEvent) => void) {
        this.sinks.add(onEvent);
        return Object.assign(() => this.sinks.delete(onEvent), { pause: () => {}, resume: () => {} });
      }
      emitWire(ev: WireEvent) { for (const s of this.sinks) s(ev); }
    }

    const port = new StreamPort();
    const rt = { id: "rt-perf", root: "/repo", name: "repo", sessionPath: "/repo/session.jsonl" };
    const composerSpy = vi.spyOn(useDraftMod, "useDraft");
    const blockSpy = vi.spyOn(turnrowsMod, "transcriptRows");
    const workbenchSpy = vi.spyOn(workbenchFilesMod, "useWorkbenchFiles");
    const pairSpy = vi.spyOn(checkpointsMod, "pairCheckpoints");
    const foldSpy = vi.spyOn(compactionMod, "compactionFold");
    const clear = () => { composerSpy.mockClear(); blockSpy.mockClear(); workbenchSpy.mockClear(); pairSpy.mockClear(); foldSpy.mockClear(); };

    render(
      <Pane
        port={port}
        rt={rt as never}
        title="Perf"
        active={true}
        visible={true}
        sideHost={null}
        side={false}
        onFocus={() => {}}
        onReport={() => {}}
        onSessionChanged={() => {}}
        pulse={0}
        findPulse={0}
        needsProject={false}
        onOpenProject={() => {}}
        onKeepHere={() => {}}
        onSettings={() => {}}
        theme="dark"
        dockW={480}
        dockMax={800}
        onDockW={() => {}}
      />,
    );

    const box = await screen.findByRole("combobox");
    await waitFor(() => expect(document.querySelectorAll(".chunk").length).toBeGreaterThanOrEqual(2));
    const settledChunkCount = document.querySelectorAll(".chunk").length;
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });

    // Start live turn and seed reasoning + text stream.
    port.liveStatus.running = true;
    await act(async () => {
      port.emitWire({ kind: "turn_started", authoredTurn: 60, msgIndex: 120, modelRef: "p/test-model" });
      port.emitWire({ kind: "reasoning", text: "seed reasoning\n", source: "executor" });
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });

    // Reasoning deltas: 0 Composer, 0 Block, 0 WorkbenchPanel, 0 pairCheckpoints/compactionFold.
    clear();
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        port.emitWire({ kind: "reasoning", text: `step ${i}\n`, source: "executor" });
        await new Promise((r) => setTimeout(r, 20));
      });
    }
    expect(composerSpy).not.toHaveBeenCalled();
    expect(blockSpy).not.toHaveBeenCalled();
    expect(workbenchSpy).not.toHaveBeenCalled();
    expect(pairSpy).not.toHaveBeenCalled();
    expect(foldSpy).not.toHaveBeenCalled();

    // Text deltas: 0 Composer, 0 Block, 0 WorkbenchPanel, 0 pairCheckpoints/compactionFold.
    await act(async () => {
      port.emitWire({ kind: "text", text: "Answer start:", source: "executor" });
      await new Promise((r) => setTimeout(r, 30));
    });
    clear();
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        port.emitWire({ kind: "text", text: ` word${i}`, source: "executor" });
        await new Promise((r) => setTimeout(r, 20));
      });
    }
    expect(composerSpy).not.toHaveBeenCalled();
    expect(blockSpy).not.toHaveBeenCalled();
    expect(workbenchSpy).not.toHaveBeenCalled();
    expect(pairSpy).not.toHaveBeenCalled();
    expect(foldSpy).not.toHaveBeenCalled();

    // tool_dispatch + tool_result: 0 Composer commits, and settled chunks do not rebuild.
    clear();
    await act(async () => {
      port.emitWire({ kind: "tool_dispatch", tool: { id: "call_1", name: "bash", args: '{"command":"test"}', readOnly: false } });
    });
    expect(composerSpy).not.toHaveBeenCalled();
    // Only the active tail chunk may rebuild; earlier settled chunks stay untouched.
    expect(blockSpy.mock.calls.length).toBeLessThan(settledChunkCount);

    // tool_progress interleaved with typing: 0 extra Composer commits (exact 1 per key), 0 blocks, 0 workbench.
    clear();
    const typed = "fast typing";
    for (let i = 1; i <= typed.length; i++) {
      act(() => {
        port.emitWire({ kind: "tool_progress", tool: { id: "call_1", name: "", output: `line ${i}\n`, readOnly: false } });
      });
      fireEvent.change(box, { target: { value: typed.slice(0, i), selectionStart: i } });
    }
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(composerSpy).toHaveBeenCalledTimes(typed.length);
    expect(blockSpy).not.toHaveBeenCalled();
    expect(workbenchSpy).not.toHaveBeenCalled();
    expect(pairSpy).not.toHaveBeenCalled();
    expect(foldSpy).not.toHaveBeenCalled();

    clear();
    await act(async () => {
      port.emitWire({ kind: "tool_result", tool: { id: "call_1", name: "bash", output: "ok", durationMs: 500, readOnly: false } });
    });
    expect(composerSpy).not.toHaveBeenCalled();
    expect(blockSpy.mock.calls.length).toBeLessThan(settledChunkCount);

    // Usage-only /status poll updates: 0 Composer commits, 0 WorkbenchPanel commits.
    clear();
    port.liveStatus = { ...port.liveStatus, used: 22_000, cacheHit: 18_000 };
    await act(async () => { await new Promise((r) => setTimeout(r, 280)); });
    expect(composerSpy).not.toHaveBeenCalled();
    expect(workbenchSpy).not.toHaveBeenCalled();
  });
});
