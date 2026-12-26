import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentPort, PushPlan } from "../port/port";

/** What a push of this repository would send, read without reaching the remote:
 *  while `shown`, again when `stamp` moves, and whenever `turns` counts
 *  a commit or a push. Null while unread or refused; asking to push says why. */
export function usePushPlan(port: AgentPort, repo: string | undefined, shown: boolean, stamp: string, turns: number) {
  const [plan, setPlan] = useState<PushPlan | null>(null);
  // The two reasons to read overlap, so only the newest answer is kept.
  const latest = useRef(0);
  const read = useCallback(() => {
    const at = ++latest.current;
    const settle = (next: PushPlan | null) => { if (at === latest.current) setPlan(next); };
    port.pushPreview(repo).then(settle, () => settle(null));
  }, [port, repo]);
  useEffect(() => { if (shown) read(); }, [shown, stamp, read]);
  useEffect(() => { if (turns) read(); }, [turns, read]);
  useEffect(() => () => { latest.current++; }, []);
  return plan;
}
