import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { HtmlCanvasCall } from "./spec";

export interface HtmlTab {
  kind: "html";
  id: string;
  title: string;
  call: HtmlCanvasCall;
}

export interface HtmlRequest {
  call: HtmlCanvasCall;
  consumed?: () => void;
}

export function useHtmlTabs(
  request: HtmlRequest | undefined,
  pick: (key: string) => void,
  setDismissed: Dispatch<SetStateAction<Set<string>>>,
) {
  const [htmlTabs, setHtmlTabs] = useState<HtmlTab[]>([]);
  useEffect(() => {
    if (!request) return;
    const id = request.call.callId || request.call.htmlId;
    const key = `html:${id}`;
    setHtmlTabs((now) => {
      const nextTab: HtmlTab = { kind: "html", id, title: request.call.spec.title, call: request.call };
      const idx = now.findIndex((t) => t.id === id);
      if (idx >= 0) {
        const copy = [...now];
        copy[idx] = nextTab;
        return copy;
      }
      return [...now, nextTab];
    });
    setDismissed((now) => {
      if (!now.has(key)) return now;
      const next = new Set(now);
      next.delete(key);
      return next;
    });
    pick(key);
    request.consumed?.();
  }, [request, pick, setDismissed]);
  return { htmlTabs, setHtmlTabs };
}
