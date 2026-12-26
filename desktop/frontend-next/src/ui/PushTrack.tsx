import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { plural, t } from "../i18n";
import type { PushPlan } from "../port/port";

// Dots past this many read as a line, and the count beside them says the number.
const DOTS = 5;

/** The history's foot: the local branch, its upstream, and the commits that have
 *  not made the trip. `button` asks to push; without a plan it stands alone. */
export function PushTrack({ plan, button }: { plan: PushPlan | null; button: ReactNode }) {
  // The dots that left stay drawn at the far end, so a push is seen to arrive.
  const [sent, setSent] = useState(0);
  const ahead = plan?.ahead ?? 0;
  useEffect(() => { if (ahead > 0) setSent(ahead); }, [ahead]);
  const upstream = plan ? `${plan.remote}/${plan.upstreamBranch}` : "";
  // The button keeps its place when the plan arrives: one replaced under the pointer loses the press.
  return (
    <div className="explorer-bar push-track">
      {plan && (
        <>
          <div className="push-track-ends">
            <span title={plan.branch}>{plan.branch}</span>
            <span title={upstream}>{upstream}</span>
          </div>
          <div className="push-track-line" data-clear={ahead === 0 ? "" : undefined} aria-hidden="true">
            {Array.from({ length: Math.min(ahead || sent, DOTS) }, (_, i) => <i key={i} style={{ "--at": i } as CSSProperties} />)}
          </div>
        </>
      )}
      <span className="explorer-bar-say">
        {plan && (ahead > 0
          ? plural(ahead, "workbench.n_1_commit_waiting", "workbench.n_commits_waiting")
          : t("workbench.upstream_has_every_commit", { upstream }))}
      </span>
      {button}
    </div>
  );
}
