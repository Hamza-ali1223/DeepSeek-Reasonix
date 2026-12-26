import { useCallback, useEffect, useState } from "react";

export type ExplorerView = "changes" | "history" | "files";

const KEY = "rx-wb-view";
const VIEWS: readonly string[] = ["changes", "history", "files"];

function saved(): ExplorerView | null {
  try {
    const v = localStorage.getItem(KEY);
    return v && VIEWS.includes(v) ? (v as ExplorerView) : null;
  } catch {
    return null;
  }
}

/** Which view the explorer shows. A view picked by hand is this browser's to
 *  remember; one shown to answer a request (search, a file) is not. With neither
 *  it follows whether anything changed until it is seen, and then stays put. */
export function useExplorerView(changed: boolean, seen: boolean) {
  const [chosen, show] = useState<ExplorerView | null>(saved);
  const view = chosen ?? (changed ? "changes" : "files");
  useEffect(() => { if (seen && chosen === null) show(view); }, [seen, chosen, view]);
  const pick = useCallback((next: ExplorerView) => {
    show(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* the view only fails to be remembered */
    }
  }, []);
  return { view, pick, show };
}
