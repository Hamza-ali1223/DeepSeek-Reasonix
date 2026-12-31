import { useCallback } from "react";
import { paneView, usePaneView, type PaneView } from "../state/paneview";
import { swapping } from "./swap";

/** Every route into a view goes through here, so the nav never grows a motion
 *  language of its own: it says which view, and this says how a pane changes
 *  from one to another. The workbench sits beside the conversation rather than
 *  over it, so picking it opens the dock the globe does. */
export function useShowView(id: string, onManualBrowser?: (on: boolean) => void): [PaneView, (to: PaneView) => void] {
  const [tab, setTab] = usePaneView(id);
  const showView = useCallback(
    (to: PaneView) => {
      const current = paneView(id);
      if (to === "browser") {
        onManualBrowser?.(true);
        if (current !== "flow") swapping(() => setTab("flow"), "tab");
        return;
      }
      if (to === "flow") onManualBrowser?.(false);
      if (current !== to) swapping(() => setTab(to), "tab");
    },
    [id, onManualBrowser, setTab],
  );
  return [tab, showView];
}
