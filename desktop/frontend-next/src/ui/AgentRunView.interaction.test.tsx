// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import "./testkit";
import { AgentRunView } from "./AgentRunView";
import type { AgentPort } from "../port/port";
import type { SubagentRun, SubagentTranscript } from "../port/subagent";

afterEach(cleanup);

function harness(jobId?: string) {
  const run: SubagentRun = { ref: "sa_1", name: "worker", kind: "task", model: "", state: "running", parentCall: "call-1", jobId, startedAt: 1, updatedAt: 1 };
  const cancelJob = vi.fn(async (_id: string) => {});
  const stopToolCall = vi.fn(async (_id: string) => {});
  // Class methods rely on `this`, matching SsePort/MockPort in production.
  class BoundPort {
    private readonly onCancelJob = cancelJob;
    private readonly onStopToolCall = stopToolCall;
    cancelJob(id: string) { return this.onCancelJob(id); }
    stopToolCall(id: string) { return this.onStopToolCall(id); }
    subagentTranscript = vi.fn(async (): Promise<SubagentTranscript> => ({ run, messages: [], after: 0, next: 0, total: 0, live: false }));
  }
  render(<AgentRunView port={new BoundPort() as unknown as AgentPort} run={{ ref: run.ref, name: run.name }} shown />);
  return { cancelJob, stopToolCall };
}

describe("stopping a sub-agent", () => {
  it("stops the background job that carries the run", async () => {
    const { cancelJob, stopToolCall } = harness("reasonix.subagent.job.af12");
    await waitFor(() => expect(document.querySelector('[data-action="agent.stop"]')).not.toBeNull());
    fireEvent.click(document.querySelector('[data-action="agent.stop"]')!);
    expect(cancelJob).toHaveBeenCalledWith("reasonix.subagent.job.af12");
    expect(stopToolCall).not.toHaveBeenCalled();
  });

  it("keeps the ordinary tool-call stop for a foreground run", async () => {
    const { cancelJob, stopToolCall } = harness();
    await waitFor(() => expect(document.querySelector('[data-action="agent.stop"]')).not.toBeNull());
    fireEvent.click(document.querySelector('[data-action="agent.stop"]')!);
    expect(stopToolCall).toHaveBeenCalledWith("call-1");
    expect(cancelJob).not.toHaveBeenCalled();
  });

  it("folds the initial task and received guidance messages by default", async () => {
    const run: SubagentRun = { ref: "sa_2", name: "worker", kind: "task", model: "", state: "running", parentCall: "call-2", startedAt: 1, updatedAt: 1 };
    const port = {
      cancelJob: vi.fn(async (_id: string) => {}),
      stopToolCall: vi.fn(async (_id: string) => {}),
      subagentTranscript: vi.fn(async (): Promise<SubagentTranscript> => ({
        run,
        messages: [
          { role: "user", content: "Long initial task\nline 2", msgIndex: 0 },
          { role: "assistant", content: "Working on it", msgIndex: 1 },
          { role: "user", content: "Parent guidance\nsecond line", msgIndex: 2 },
        ],
        after: 0, next: 3, total: 3, live: false,
      })),
    } as unknown as AgentPort;
    render(<AgentRunView port={port} run={{ ref: run.ref, name: run.name }} shown />);
    await waitFor(() => expect(document.querySelector("details.agentrun-task")).not.toBeNull());
    expect(document.querySelector("details.agentrun-task")?.hasAttribute("open")).toBe(false);
    await waitFor(() => expect(document.querySelector("details.user-fold")).not.toBeNull());
    expect(document.querySelector("details.user-fold")?.hasAttribute("open")).toBe(false);
  });
});
