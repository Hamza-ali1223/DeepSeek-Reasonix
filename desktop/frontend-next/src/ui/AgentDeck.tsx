import { t } from "../i18n";
import { elapsed } from "../i18n/format";
import type { SubagentRun } from "../port/subagent";
import { delegateStateLabel, delegateStatus, delegateStatusLabel, type DelegateStatus } from "./delegation";
import { agentsIn } from "./panels/derive";
import type { Task } from "./panels/Agents";
import { AgentAvatar, nameOf } from "./cards/SubagentGroup";
import { useWatched } from "./Cost";
import { RMark } from "./RMark";
import { StudioIcon } from "./StudioIcon";

/** The session's delegates as the run rail's reading opens them: who, sent to
 *  do what, and where each stands; a row opens that run. */
export function AgentDeck({ tasks, runs = [], onOpen, onOpenRunRef, onStop, onCancelJob }: { tasks: Task[]; runs?: SubagentRun[]; onOpen: (taskId: string) => void; onOpenRunRef?: (run: Pick<SubagentRun, "ref" | "name">) => void; onStop?: (callId: string) => void; onCancelJob?: (id: string) => Promise<void> }) {
  const live = tasks.filter((x) => x.running);
  const liveRuns = runs.filter((r) => r.state === "running");
  const canStopAll = (live.length > 0 && !!onStop) || (liveRuns.some((r) => r.jobId || r.parentCall) && (!!onCancelJob || !!onStop));
  const stopAll = () => {
    live.forEach((x) => x.tool.id && onStop?.(x.tool.id));
    liveRuns.forEach((r) => {
      if (r.jobId && onCancelJob) void onCancelJob(r.jobId).catch(() => {});
      else if (r.parentCall && onStop) onStop(r.parentCall);
    });
  };
  return (
    <div className="agent-deck">
      <header className="agent-deck-head">
        <b>{t("subagent.deck.title")}</b>
        <span>{t("subagent.deck.count", { live: agentsIn(live) + liveRuns.length, total: agentsIn(tasks) + runs.length })}</span>
      </header>
      {liveRuns.map((r) => <RunRow key={r.ref} run={r} onOpen={onOpenRunRef} />)}
      {tasks.map((x) => <DeckRow key={x.id} task={x} status={delegateStatus(x.running, x.tool)} onOpen={onOpen} />)}
      {runs.filter((r) => r.state !== "running").map((r) => <RunRow key={r.ref} run={r} onOpen={onOpenRunRef} />)}
      <footer className="agent-deck-foot">
        <span>{t("subagent.deck.hint")}</span>
        {canStopAll && (
          <button type="button" className="agent-quiet" data-action="agent.stop-all" onClick={stopAll}>{t("common.stop_all")}</button>
        )}
      </footer>
    </div>
  );
}

function runRowStatus(state: SubagentRun["state"]): DelegateStatus {
  if (state === "running") return "running";
  if (state === "completed") return "done";
  if (state === "failed") return "failed";
  return "refused";
}

function RunRow({ run, onOpen }: { run: SubagentRun; onOpen?: (run: Pick<SubagentRun, "ref" | "name">) => void }) {
  const status = runRowStatus(run.state);
  const watched = useWatched(status === "running", run.jobId ?? run.ref);
  const took = run.state !== "running" && run.updatedAt > run.startedAt ? elapsed(run.updatedAt - run.startedAt) : "";
  const reading = status === "running"
    ? [delegateStateLabel(run.state), watched ? elapsed(watched) : ""]
    : [delegateStateLabel(run.state), took];
  return (
    <button type="button" className="ag agent-deck-row" data-status={status} data-action="agent.open" data-target={run.ref}
      aria-label={t("subagent.deck.open_full", { name: run.name })} onClick={() => onOpen?.({ ref: run.ref, name: run.name })}>
      <AgentAvatar name={run.name} />
      <span className="agent-deck-who">
        <b title={run.name}>{run.name}</b>
        {run.model && <span title={run.model}>{run.model}</span>}
      </span>
      <span className="agent-deck-state">
        {status === "running" && <RMark className="plan-spin" />}
        {reading.filter(Boolean).join(" · ")}
      </span>
      <StudioIcon name="chevron" className="agent-deck-go" />
    </button>
  );
}

function DeckRow({ task, status, onOpen }: { task: Task; status: DelegateStatus; onOpen: (taskId: string) => void }) {
  const watched = useWatched(status === "running", task.tool.id);
  const name = nameOf(task);
  const took = task.tool.durationMs ? elapsed(task.tool.durationMs) : "";
  const reading = status === "running" ? [t("subagent.step", { n: Math.max(task.children.length, 1) }), watched ? elapsed(watched) : ""]
    : [delegateStatusLabel(status), took];
  return (
    <button type="button" className="ag agent-deck-row" data-status={status} data-action="agent.open" data-target={task.id}
      aria-label={t("subagent.deck.open_full", { name })} title={status === "failed" ? task.tool.err : undefined} onClick={() => onOpen(task.id)}>
      <AgentAvatar name={name} />
      <span className="agent-deck-who">
        <b title={name}>{name}{(task.tool.profile?.count ?? 1) > 1 ? ` ×${task.tool.profile?.count}` : ""}</b>
        {task.tool.profile?.label && <span title={task.tool.profile.label}>{task.tool.profile.label}</span>}
      </span>
      <span className="agent-deck-state">
        {status === "running" && <RMark className="plan-spin" />}
        {reading.filter(Boolean).join(" · ")}
      </span>
      <StudioIcon name="chevron" className="agent-deck-go" />
    </button>
  );
}
