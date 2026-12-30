import type { ProcessEntry } from "./process";
import type { SubagentRun, SubagentTranscript } from "./subagent";
import type { WireEvent } from "./wire";

/** What this conversation has handed off or has running. */
export interface RunningWorkPort {
  // The sub-agent runs this conversation spawned, running or finished, newest
  // first, and one run's conversation a page at a time: a running run is read
  // live. A run of another conversation is refused (subagent.not_owned).
  subagents(): Promise<SubagentRun[]>;
  subagentTranscript(ref: string, after?: number, limit?: number): Promise<SubagentTranscript>;
  streamSubagentTranscript?(
    ref: string,
    after: number,
    onPage: (page: SubagentTranscript) => void,
    onError: (err: unknown) => void,
    onDelta?: (ev: WireEvent) => void,
  ): { close: () => void } | undefined;
  steerSubagent?(ref: string, text: string): Promise<void>;
  // What this session has running now across owners, read when asked and never
  // pushed: a window that does not open the list pays nothing for it.
  processes(): Promise<ProcessEntry[]>;
}
