// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "./testkit";
import { AgentRunView } from "./AgentRunView";
import { DeckChips } from "./DeckChips";
import type { AgentPort, HistoryMessage } from "../port/port";
import type { SubagentRun, SubagentTranscript } from "../port/subagent";
import type { Task } from "./panels/Agents";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const run = (over: Partial<SubagentRun> = {}): SubagentRun =>
  ({ ref: "sa_1", name: "audit", kind: "task", model: "deepseek/pro", state: "running", startedAt: 1, updatedAt: 2, ...over });

const say = (content: string, msgIndex: number): HistoryMessage => ({ role: "assistant", content, msgIndex });

function reader(pages: SubagentTranscript[]) {
  const calls: number[] = [];
  const port = {
    workspaceImageURL: () => "",
    subagentTranscript: vi.fn(async (_ref: string, after = 0) => {
      calls.push(after);
      return pages.find((p) => p.after === after) ?? pages[pages.length - 1];
    }),
  } as unknown as AgentPort;
  return { port, calls };
}

const page = (messages: HistoryMessage[], after: number, over: Partial<SubagentTranscript> = {}): SubagentTranscript => ({
  run: run(), messages, after, next: after + messages.length, total: after + messages.length, live: true, ...over,
});

describe("a sub-agent run read from the kernel's record", () => {
  it("shows what the run said and the state the kernel reports", async () => {
    const { port } = reader([page([say("reading the schema", 1)], 0, { live: false, run: run({ state: "completed" }) })]);
    render(<AgentRunView port={port} run={{ ref: "sa_1", name: "audit" }} shown />);
    expect(await screen.findByText(/reading the schema/)).toBeTruthy();
    expect(screen.getByText("已完成")).toBeTruthy();
    expect(screen.getByText("deepseek/pro")).toBeTruthy();
  });

  it("streams live updates over SSE without polling, deduplicates cursors, and closes once finished", async () => {
    let emit: ((p: SubagentTranscript) => void) | undefined;
    const close = vi.fn();
    const streamSubagentTranscript = vi.fn((_ref: string, _after: number, onPage: (p: SubagentTranscript) => void) => {
      emit = onPage;
      return { close };
    });
    const { port } = reader([]);
    Object.assign(port, { streamSubagentTranscript });

    render(<AgentRunView port={port} run={{ ref: "sa_1", name: "audit" }} shown />);
    expect(streamSubagentTranscript).toHaveBeenCalledWith("sa_1", 0, expect.any(Function), expect.any(Function), expect.any(Function));
    expect(port.subagentTranscript).not.toHaveBeenCalled();

    act(() => { emit?.(page([say("first", 1)], 0)); });
    await screen.findByText(/first/);

    // Duplicate msgIndex from a catch-up frame must not duplicate rows.
    act(() => { emit?.(page([say("first", 1), say("second", 2)], 1)); });
    await screen.findByText(/second/);
    expect(screen.getAllByText(/first/)).toHaveLength(1);
    expect(close).not.toHaveBeenCalled();

    act(() => { emit?.(page([], 2, { live: false, run: run({ state: "completed" }) })); });
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  });

  it("backs off SSE reconnects when live and cancels pending retries on unmount", async () => {
    vi.useFakeTimers();
    let fail: ((err: unknown) => void) | undefined;
    const streamSubagentTranscript = vi.fn((_ref: string, _after: number, _onPage: (p: SubagentTranscript) => void, onError: (err: unknown) => void) => {
      fail = onError;
      return { close: vi.fn() };
    });
    const { port } = reader([page([say("alive", 1)], 0, { live: true })]);
    Object.assign(port, { streamSubagentTranscript });

    const view = render(<AgentRunView port={port} run={{ ref: "sa_1", name: "audit" }} shown />);
    expect(streamSubagentTranscript).toHaveBeenCalledTimes(1);

    await act(async () => {
      fail?.(new Event("error"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(streamSubagentTranscript).toHaveBeenCalledTimes(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(streamSubagentTranscript).toHaveBeenCalledTimes(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(150); });
    expect(streamSubagentTranscript).toHaveBeenCalledTimes(2);

    // Second consecutive SSE failure backs off to 1000ms (not reset by HTTP fallback).
    await act(async () => {
      fail?.(new Event("error"));
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(streamSubagentTranscript).toHaveBeenCalledTimes(2);

    view.unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(streamSubagentTranscript).toHaveBeenCalledTimes(2);
  });

  it("swaps waiting indicator for live thinking deltas, clears without duplication on commit, and resets on ref switch", async () => {
    let emitPage: ((p: SubagentTranscript) => void) | undefined;
    let emitDelta: ((ev: { kind: string; text?: string }) => void) | undefined;
    const streamSubagentTranscript = vi.fn((_ref: string, _after: number, onPage: (p: SubagentTranscript) => void, _onError: (err: unknown) => void, onDelta?: (ev: { kind: string; text?: string }) => void) => {
      emitPage = onPage;
      emitDelta = onDelta;
      return { close: vi.fn() };
    });
    const { port } = reader([]);
    Object.assign(port, { streamSubagentTranscript });

    const view = render(<AgentRunView port={port} run={{ ref: "sa_1", name: "audit" }} shown />);
    act(() => { emitPage?.(page([], 0, { live: true, run: run({ state: "running" }) })); });
    await waitFor(() => expect(document.querySelector(".await")).not.toBeNull());

    // Live reasoning delta clears "Waiting for a response" and renders live thinking.
    act(() => { emitDelta?.({ kind: "reasoning", text: "checking graph edges" }); });
    await waitFor(() => expect(document.querySelector(".await")).toBeNull());
    expect(await screen.findByText(/checking graph edges/)).toBeTruthy();

    // Committed page replaces live delta with zero duplication.
    act(() => { emitPage?.(page([{ role: "assistant", content: "answer text", reasoning: "checking graph edges", msgIndex: 1 }], 0, { next: 1, total: 1, live: true })); });
    await screen.findByText(/answer text/);
    expect(screen.getAllByText(/checking graph edges/)).toHaveLength(1);

    // Switching run.ref clears live tail cleanly.
    view.rerender(<AgentRunView port={port} run={{ ref: "sa_2", name: "other" }} shown />);
    expect(screen.queryByText(/answer text/)).toBeNull();
  });

  it("reconciles live tool_dispatch deltas with committed toolCalls without duplicating cards", async () => {
    let emitPage: ((p: SubagentTranscript) => void) | undefined;
    let emitDelta: ((ev: Record<string, unknown>) => void) | undefined;
    const streamSubagentTranscript = vi.fn((_ref: string, _after: number, onPage: (p: SubagentTranscript) => void, _onError: (err: unknown) => void, onDelta?: (ev: Record<string, unknown>) => void) => {
      emitPage = onPage;
      emitDelta = onDelta;
      return { close: vi.fn() };
    });
    const { port } = reader([]);
    Object.assign(port, { streamSubagentTranscript });

    render(<AgentRunView port={port} run={{ ref: "sa_1", name: "audit" }} shown />);
    act(() => {
      emitPage?.(page([{
        role: "assistant", content: "", msgIndex: 1,
        toolCalls: [{ id: "call_1", name: "read_file", arguments: "{\"path\":\"a.go\"}" }],
      }], 0, { next: 1, total: 1, live: true }));
    });
    act(() => {
      emitDelta?.({ kind: "tool_dispatch", tool: { id: "call_1", name: "read_file", args: "{\"path\":\"a.go\"}" } });
    });
    await waitFor(() => {
      const cards = document.querySelectorAll('[data-call="call_1"]');
      expect(cards).toHaveLength(1);
      expect(cards[0].hasAttribute("data-running")).toBe(true);
    });
  });

  it("steers a running sub-agent, shows errors, disables when finished, and resets on ref switch", async () => {
    let emit: ((p: SubagentTranscript) => void) | undefined;
    const steerSubagent = vi.fn(async (_ref: string, text: string) => {
      if (text === "fail") throw new Error("rate limited");
    });
    const streamSubagentTranscript = vi.fn((_ref: string, _after: number, onPage: (p: SubagentTranscript) => void) => {
      emit = onPage;
      return { close: vi.fn() };
    });
    const { port } = reader([]);
    Object.assign(port, { streamSubagentTranscript, steerSubagent });

    const view = render(<AgentRunView port={port} run={{ ref: "sa_1", name: "audit" }} shown />);
    act(() => { emit?.(page([say("working", 1)], 0, { live: true, run: run({ state: "running" }) })); });

    const input = await screen.findByLabelText("向运行中的子代理发送指示") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "look in v2/" } });
    fireEvent.click(document.querySelector('[data-action="agent.steer"]')!);
    await waitFor(() => expect(steerSubagent).toHaveBeenCalledWith("sa_1", "look in v2/"));
    expect(input.value).toBe("");

    fireEvent.change(input, { target: { value: "fail" } });
    fireEvent.click(document.querySelector('[data-action="agent.steer"]')!);
    expect((await screen.findByRole("alert")).textContent).toContain("rate limited");

    view.rerender(<AgentRunView port={port} run={{ ref: "sa_2", name: "other" }} shown />);
    expect(screen.queryByRole("alert")).toBeNull();

    act(() => { emit?.(page([say("done", 1)], 0, { live: false, run: run({ ref: "sa_2", state: "completed" }) })); });
    await screen.findByText(/done/);
    expect(document.querySelector('[data-action="agent.steer"]')).toBeNull();
  });

  it("reads further pages straight away when the run holds more than one page", async () => {
    const { port, calls } = reader([
      page([say("one", 1)], 0, { total: 2 }),
      page([say("two", 2)], 1, { live: false, run: run({ state: "completed" }) }),
    ]);
    render(<AgentRunView port={port} run={{ ref: "sa_1", name: "audit" }} shown />);
    await screen.findByText(/two/);
    expect(calls).toEqual([0, 1]);
  });

  it("says why it cannot be read instead of staying empty", async () => {
    const port = { workspaceImageURL: () => "", subagentTranscript: vi.fn(async () => { throw new Error("no such run"); }) } as unknown as AgentPort;
    render(<AgentRunView port={port} run={{ ref: "sa_1", name: "audit" }} shown />);
    expect((await screen.findByRole("alert")).textContent).toContain("no such run");
  });

  it("reads nothing while its tab is not shown", () => {
    const { port } = reader([page([say("x", 1)], 0)]);
    render(<AgentRunView port={port} run={{ ref: "sa_1", name: "audit" }} shown={false} />);
    expect(port.subagentTranscript).not.toHaveBeenCalled();
  });
});

const task = (id: string, call: string): Task =>
  ({ t: "tool", id, running: false, children: [], tool: { id: call, name: "task", args: '{"subagent_type":"Explore"}', profile: { name: "audit", count: 1 } } }) as unknown as Task;

describe("opening a sub-agent from the deck", () => {
  const open = async (onOpenRun: (call: string) => Promise<boolean>) => {
    render(<DeckChips tasks={[task("t1", "call_1")]} jobs={[]} open="agents" onOpen={vi.fn()} onOpenRun={onOpenRun} />);
    await act(async () => { fireEvent.click(document.querySelector('[data-action="agent.open"]')!); });
  };

  it("opens the run beside the conversation, by the call that spawned it, and keeps the dialog shut", async () => {
    const onOpenRun = vi.fn(async () => true);
    await open(onOpenRun);
    expect(onOpenRun).toHaveBeenCalledWith("call_1");
    expect(document.querySelector(".agent-tx")).toBeNull();
  });

  it("falls back to the full-record dialog when the call has no run to read", async () => {
    await open(vi.fn(async () => false));
    await waitFor(() => expect(document.querySelector(".agent-tx")).not.toBeNull());
  });

  it("falls back to the dialog when the window has no way to open a run", async () => {
    render(<DeckChips tasks={[task("t1", "call_1")]} jobs={[]} open="agents" onOpen={vi.fn()} />);
    await act(async () => { fireEvent.click(document.querySelector('[data-action="agent.open"]')!); });
    await waitFor(() => expect(document.querySelector(".agent-tx")).not.toBeNull());
  });

  it("surfaces a resumed canonical sub-agent in a reopened session, opens it by ref, and stops its job", async () => {
    const onOpenRunRef = vi.fn();
    const onCancelJob = vi.fn(async (_id: string) => {});
    const resumed = run({ ref: "sa_resumed", name: "shuffle-survey", state: "running", jobId: "reasonix.subagent.job.r1", parentCall: "old_call" });
    render(<DeckChips tasks={[]} runs={[resumed]} jobs={[]} open="agents" onOpen={vi.fn()} onOpenRunRef={onOpenRunRef} onCancelJob={onCancelJob} />);
    const chip = document.querySelector('[data-action="deck.agents"]');
    expect(chip).not.toBeNull();
    expect(chip?.hasAttribute("data-live")).toBe(true);
    fireEvent.click(document.querySelector('[data-action="agent.open"][data-target="sa_resumed"]')!);
    expect(onOpenRunRef).toHaveBeenCalledWith({ ref: "sa_resumed", name: "shuffle-survey" });
    fireEvent.click(document.querySelector('[data-action="agent.stop-all"]')!);
    expect(onCancelJob).toHaveBeenCalledWith("reasonix.subagent.job.r1");
  });

  it("expands a multi-spawn tool call into all N individual runs without double-counting", () => {
    const onOpenRunRef = vi.fn();
    const fleetTask = ({
      t: "tool", id: "t_fleet", running: true, children: [],
      tool: { id: "call_fleet", name: "use_capability", args: "{}", profile: { name: "fleet", count: 4 } },
    }) as unknown as Task;
    const children = [1, 2, 3, 4].map((n) =>
      run({ ref: `sa_${n}`, name: `worker-${n}`, parentCall: "call_fleet", state: n <= 2 ? "running" : "completed" }),
    );
    render(<DeckChips tasks={[fleetTask]} runs={children} jobs={[]} open="agents" onOpen={vi.fn()} onOpenRunRef={onOpenRunRef} />);
    const chip = document.querySelector('[data-action="deck.agents"]');
    expect(chip?.querySelector("b")?.textContent).toBe("2");
    expect(document.querySelector(".agent-deck-head")?.textContent).toContain("2");
    expect(document.querySelector(".agent-deck-head")?.textContent).toContain("4");
    const rows = document.querySelectorAll('[data-action="agent.open"]');
    expect(rows).toHaveLength(4);
    fireEvent.click(document.querySelector('[data-action="agent.open"][data-target="sa_3"]')!);
    expect(onOpenRunRef).toHaveBeenCalledWith({ ref: "sa_3", name: "worker-3" });
  });
});

describe("the sub-agent tab's frame", () => {
  const asked = (content: string): HistoryMessage => ({ role: "user", content, msgIndex: 0 });

  it("puts the task the main session handed over above the run, once", async () => {
    const { port } = reader([page([asked("给 export 补测试，只改 tests/"), say("reading the schema", 1)], 0, { live: false, run: run({ state: "completed" }) })]);
    render(<AgentRunView port={port} run={{ ref: "sa_1", name: "audit" }} shown />);
    await screen.findByText(/reading the schema/);
    expect(document.querySelector(".agentrun-task")?.textContent).toContain("给 export 补测试，只改 tests/");
    expect(screen.getAllByText(/给 export 补测试/)).toHaveLength(1);
  });

  it("stops the run through the call that spawned it while it runs, and only then", async () => {
    const { port } = reader([page([say("working", 1)], 0, { live: false, run: run({ parentCall: "call-9" }) })]);
    const stopToolCall = vi.fn(async () => {});
    Object.assign(port, { stopToolCall });
    const view = render(<AgentRunView port={port} run={{ ref: "sa_1", name: "audit" }} shown />);
    fireEvent.click(await screen.findByRole("button", { name: "停止子代理" }));
    expect(stopToolCall).toHaveBeenCalledWith("call-9");
    view.unmount();
    const done = reader([page([say("done", 1)], 0, { live: false, run: run({ parentCall: "call-9", state: "completed" }) })]);
    render(<AgentRunView port={done.port} run={{ ref: "sa_1", name: "audit" }} shown />);
    await screen.findByText(/done/);
    expect(screen.queryByRole("button", { name: "停止子代理" })).toBeNull();
  });

  it("goes back to the group in the conversation by the spawning call", async () => {
    const { port } = reader([page([say("working", 1)], 0, { live: false, run: run({ parentCall: "call-9", state: "completed" }) })]);
    const onShowCall = vi.fn();
    render(<AgentRunView port={port} run={{ ref: "sa_1", name: "audit" }} shown onShowCall={onShowCall} />);
    fireEvent.click(await screen.findByRole("button", { name: "回到对话里那一组" }));
    expect(onShowCall).toHaveBeenCalledWith("call-9");
  });
});
