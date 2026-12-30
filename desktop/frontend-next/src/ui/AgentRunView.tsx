import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { t } from "../i18n";
import { reason } from "../i18n/kernel";
import { fromHistory, initialState, reduce, type Item } from "../state/session";
import type { AgentPort, HistoryMessage } from "../port/port";
import type { SubagentRun, SubagentTranscript } from "../port/subagent";
import type { WireEvent } from "../port/wire";
import { delegateStateLabel } from "./delegation";
import { Transcript } from "./Transcript";
import { useOrbitalLive } from "./orbitalLive";
import { AgentAvatar } from "./cards/SubagentGroup";

const RETRY_BASE_MS = 500;
const RETRY_MAX_MS = 5000;
const noop = async () => undefined as never;
const EMPTY_WAIT = {};
const none = { entering: [] as string[], onEntered: () => {}, onExtInvoke: () => {}, checkpoints: new Map(), onOpenProject: () => {}, onKeepHere: () => {}, takeovers: {}, needsProject: false };

function mergeMessages(prev: HistoryMessage[], incoming: HistoryMessage[], reset: boolean): HistoryMessage[] {
  if (reset) return incoming;
  if (incoming.length === 0) return prev;
  const seen = new Set(prev.map((m) => m.msgIndex));
  const added = incoming.filter((m) => !seen.has(m.msgIndex));
  return added.length ? [...prev, ...added] : prev;
}

/** A sub-agent run read from the kernel's own record. Live runs stream pages
 *  over SSE from the last cursor; finished runs or transports without SSE read
 *  one-shot pages directly. */
export function AgentRunView({ port, run, shown, onShowCall }: { port: AgentPort; run: Pick<SubagentRun, "ref" | "name">; shown: boolean; onShowCall?: (callId: string) => void }) {
  const [messages, setMessages] = useState<HistoryMessage[]>([]);
  const [info, setInfo] = useState<SubagentRun>();
  const [failed, setFailed] = useState("");
  const [steerText, setSteerText] = useState("");
  const [steering, setSteering] = useState(false);
  const [steerError, setSteerError] = useState("");
  const [waitSince, setWaitSince] = useState<number | undefined>();
  const [liveState, setLiveState] = useState(initialState);
  const scroll = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMessages([]);
    setInfo(undefined);
    setFailed("");
    setSteerText("");
    setSteering(false);
    setSteerError("");
    setWaitSince(undefined);
    setLiveState(initialState);
  }, [port, run.ref]);

  useEffect(() => {
    if (!shown) return;
    let current = true;
    let cursor = 0;
    let retryAttempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let stream: { close: () => void } | undefined;

    const applyPage = (page: SubagentTranscript) => {
      if (!current) return;
      const reset = page.after === 0 && cursor === 0;
      const advanced = page.next > cursor;
      cursor = Math.max(cursor, page.next);
      setInfo(page.run);
      setFailed("");
      if (page.messages.length || reset) {
        setMessages((all) => mergeMessages(all, page.messages, reset));
      }
      if (advanced || reset || !page.live) {
        setLiveState(initialState);
      }
      if (page.run.state !== "running") {
        setWaitSince(undefined);
      } else if (advanced || reset) {
        setWaitSince(Date.now());
      } else {
        setWaitSince((prev) => prev ?? Date.now());
      }
      if (!page.live) {
        stream?.close();
        stream = undefined;
      }
    };

    const applyDelta = (ev: WireEvent) => {
      if (!current) return;
      if (ev.kind === "stream_attempt" && ev.streamAttempt?.action === "discard") {
        setLiveState(initialState);
        setWaitSince(Date.now());
        return;
      }
      if (ev.kind === "reasoning" || ev.kind === "text" || ev.kind === "tool_dispatch" || ev.kind === "tool_progress") {
        setWaitSince(undefined);
        setLiveState((prev) => reduce(prev, ev));
        return;
      }
      if (ev.kind === "tool_result") {
        setLiveState((prev) => reduce(prev, ev));
        setWaitSince(Date.now());
      }
    };

    const readPages = async (after: number): Promise<boolean> => {
      let next = after;
      while (current) {
        const page = await port.subagentTranscript(run.ref, next);
        if (!current) return false;
        applyPage(page);
        if (page.next < page.total && page.next > next) {
          next = page.next;
          continue;
        }
        return page.live;
      }
      return false;
    };

    const openStream = () => {
      if (!current || !port.streamSubagentTranscript) return false;
      const opened = port.streamSubagentTranscript(
        run.ref,
        cursor,
        (page) => {
          retryAttempt = 0;
          applyPage(page);
        },
        () => {
          stream = undefined;
          if (!current) return;
          setLiveState(initialState);
          void readPages(cursor).then(
            (live) => {
              if (!current || !live) return;
              const delay = Math.min(RETRY_BASE_MS * 2 ** retryAttempt, RETRY_MAX_MS);
              retryAttempt++;
              clearTimeout(retryTimer);
              retryTimer = setTimeout(() => {
                retryTimer = undefined;
                if (current) openStream();
              }, delay);
            },
            (e) => {
              if (current) setFailed(reason(e));
            },
          );
        },
        applyDelta,
      );
      if (!opened) return false;
      stream = opened;
      return true;
    };

    if (!openStream()) {
      void readPages(0).catch((e) => {
        if (current) setFailed(reason(e));
      });
    }
    return () => {
      current = false;
      clearTimeout(retryTimer);
      retryTimer = undefined;
      stream?.close();
      stream = undefined;
    };
  }, [port, run.ref, shown]);

  const sendSteer = async (e: FormEvent) => {
    e.preventDefault();
    const text = steerText.trim();
    if (!text || !port.steerSubagent || steering) return;
    setSteering(true);
    setSteerError("");
    try {
      await port.steerSubagent(run.ref, text);
      setSteerText("");
    } catch (err) {
      setSteerError(reason(err));
    } finally {
      setSteering(false);
    }
  };

  // The run's first user message is the task the main session handed over; it
  // heads the tab instead of reading as a line of the run.
  const all = useMemo(() => fromHistory(messages, { snapshot: run.ref }).items, [messages, run.ref]);
  const task = all[0]?.t === "user" ? all[0].text : "";
  const committed = task ? all.slice(1) : all;
  const items = useMemo(() => {
    if (liveState.items.length === 0) return committed;
    const liveTools = new Map<string, Item>();
    for (const it of liveState.items) {
      if (it.t === "tool" && it.tool.id) liveTools.set(it.tool.id, it);
    }
    const matched = new Set<string>();
    const merged = committed.map((it) => {
      if (it.t === "tool" && it.tool.id) {
        const live = liveTools.get(it.tool.id);
        if (live) {
          matched.add(it.tool.id);
          return live;
        }
      }
      return it;
    });
    const tail = liveState.items.filter((it) => !(it.t === "tool" && it.tool.id && matched.has(it.tool.id)));
    return tail.length ? [...merged, ...tail] : merged;
  }, [committed, liveState.items]);
  const running = info?.state === "running";
  const orbital = useOrbitalLive(items, running, false);
  const waiting = useMemo(() => (running && waitSince ? { ttftSince: waitSince } : EMPTY_WAIT), [running, waitSince]);
  const status = info ? delegateStateLabel(info.state) : "";
  const call = info?.parentCall;
  const canSteer = info?.state === "running" && !!port.steerSubagent;
  const stop = info?.jobId && port.cancelJob
    ? () => port.cancelJob(info.jobId!)
    : call && port.stopToolCall
      ? () => port.stopToolCall(call)
      : undefined;
  return (
    <div className="agentrun" data-state={info?.state}>
      <div className="agentrun-hd">
        <AgentAvatar name={run.name} />
        <span className="who" title={run.name}>{run.name}</span>
        {info?.model && <span className="model" title={info.model}>{info.model}</span>}
        {info?.state === "running" && stop ? (
          <button type="button" className="agentrun-stop" data-action="agent.stop" onClick={() => void stop().catch(() => {})}>{t("subagent.tab.stop")}</button>
        ) : status && <span className="rt">{status}</span>}
      </div>
      {task && (
        <details className="agentrun-task">
          <summary><b>{t("subagent.tab.task")}</b></summary>
          <p>{task}</p>
        </details>
      )}
      {failed && <div className="workbench-error" role="alert">{failed}</div>}
      {!failed && !info && <div className="workbench-empty">{t("common.loading")}</div>}
      {info && (
        <Transcript items={items} {...none} waiting={waiting} orbital={orbital} scroll={scroll} revision={messages.length + liveState.items.length} hidden={false} focus={null} onApprove={noop} onFullAccess={noop} onPlan={noop} onAnswer={noop} onForget={noop}
          onExtSubmit={noop} onPrepareRewind={noop} onCommitRewind={noop} onPrepareFileRevert={noop} onCommitFileRevert={noop} port={port} turnRunning={running} foldUserMessages />
      )}
      {info && canSteer ? (
        <form className="agentrun-steer" data-action="agent.steer-form" onSubmit={(e) => void sendSteer(e)}>
          <div className="agentrun-steer-row">
            <input
              type="text"
              className="agentrun-steer-input"
              data-action="agent.steer-input"
              value={steerText}
              onChange={(e) => setSteerText(e.target.value)}
              placeholder={t("subagent.tab.steer_placeholder")}
              aria-label={t("subagent.tab.steer_label")}
              disabled={steering}
            />
            <button type="submit" className="agentrun-steer-send" data-action="agent.steer" disabled={steering || !steerText.trim()}>
              {steering ? t("subagent.tab.steer_sending") : t("subagent.tab.steer_send")}
            </button>
          </div>
          {steerError && <div className="agentrun-steer-err" role="alert">{steerError}</div>}
          {call && onShowCall && <button type="button" className="agentrun-steer-back" data-action="agent.show-call" onClick={() => onShowCall(call)}>{t("subagent.tab.back")}</button>}
        </form>
      ) : info && (
        <p className="agentrun-note">
          {t("subagent.tab.read_only")}
          {call && onShowCall && <button type="button" data-action="agent.show-call" onClick={() => onShowCall(call)}>{t("subagent.tab.back")}</button>}
        </p>
      )}
    </div>
  );
}
