import { useCallback, useEffect, useState } from "react";
import type { AgentPort } from "../port/port";
import type { SubagentRun } from "../port/subagent";
import type { AgentRequest } from "./useAgentTabs";

/** Opening a task card's sub-agents in the workbench. The kernel's list pairs a
 *  run with the tool call that spawned it, so the card names its runs exactly.
 *  False means this call has no run to read — an older session, or a kernel
 *  without the route — and the caller keeps its own view. */
export function useAgentRequest(port: AgentPort, reveal: () => void, refreshKey = "") {
  const [request, setRequest] = useState<AgentRequest>();
  const [runs, setRuns] = useState<SubagentRun[]>([]);
  useEffect(() => () => setRequest(undefined), [port]);
  useEffect(() => {
    if (!port.subagents) return;
    let current = true;
    port.subagents().then(
      (list) => { if (current) setRuns(list); },
      () => { if (current) setRuns([]); },
    );
    return () => { current = false; };
  }, [port, refreshKey]);
  const open = useCallback(async (call: string): Promise<boolean> => {
    let matched;
    try {
      matched = (await port.subagents()).filter((run) => run.parentCall === call);
    } catch {
      return false;
    }
    if (matched.length === 0) return false;
    const req: AgentRequest = {
      runs: matched.map((run) => ({ ref: run.ref, name: run.name })),
      consumed: () => setRequest((now) => (now === req ? undefined : now)),
    };
    setRequest(req);
    reveal();
    return true;
  }, [port, reveal]);
  const openRef = useCallback((run: Pick<SubagentRun, "ref" | "name">) => {
    const req: AgentRequest = {
      runs: [{ ref: run.ref, name: run.name }],
      consumed: () => setRequest((now) => (now === req ? undefined : now)),
    };
    setRequest(req);
    reveal();
  }, [reveal]);
  const openJob = useCallback((job: { id: string; name: string }) => {
    const req: AgentRequest = { jobs: [job], consumed: () => setRequest((now) => (now === req ? undefined : now)) };
    setRequest(req);
    reveal();
  }, [reveal]);
  return { request, runs, open, openRef, openJob };
}
