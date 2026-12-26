import { useRef, type KeyboardEvent } from "react";
import { t } from "../i18n";
import type { ExplorerView } from "./useExplorerView";

export interface ExplorerTab {
  view: ExplorerView;
  label: string;
  // What waits in the view, in words; absent draws no dot.
  waits?: string;
}

/** The explorer's views as one tab stop: arrows, Home and End move and select. */
export function ExplorerTabs({ tabs, view, id, onView }: { tabs: ExplorerTab[]; view: ExplorerView; id: string; onView: (view: ExplorerView) => void }) {
  const strip = useRef<HTMLDivElement>(null);
  const move = (e: KeyboardEvent, at: number) => {
    const last = tabs.length - 1;
    const to = { ArrowRight: at === last ? 0 : at + 1, ArrowLeft: at === 0 ? last : at - 1, Home: 0, End: last }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    onView(tabs[to].view);
    strip.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };
  return (
    <div className="explorer-tabs" role="tablist" ref={strip} aria-label={t("workbench.explorer")}>
      {tabs.map((tab, at) => (
        <button type="button" role="tab" key={tab.view} id={`${id}-tab-${tab.view}`} aria-controls={`${id}-${tab.view}`}
          aria-selected={tab.view === view} tabIndex={tab.view === view ? 0 : -1}
          data-action-click="workbench.view" data-action-keydown="workbench.view" data-value={tab.view}
          onClick={() => onView(tab.view)} onKeyDown={(e) => move(e, at)}>
          <span>{tab.label}</span>
          {tab.waits && <i role="img" aria-label={tab.waits} title={tab.waits} />}
        </button>
      ))}
    </div>
  );
}
