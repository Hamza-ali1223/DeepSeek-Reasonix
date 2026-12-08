import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { t } from "../i18n";
import { listenAction } from "./listen";
import type { SelectionAt } from "./SelectionBar";

function scrollerTop(el: HTMLElement): number {
  for (let at: HTMLElement | null = el; at; at = at.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at.getBoundingClientRect().top;
  }
  return 0;
}

export type FlowSelection =
  | { kind: "reply"; itemId: string; text: string; range: Range }
  | { kind: "tool" | "thinking"; source: string; text: string; range: Range };

// Read a non-empty single-range selection inside the transcript using structural
// DOM attributes only — never scraping display wording or admitting streaming cards.
export function readFlowSelection(root: HTMLElement): FlowSelection | null {
  const sel = document.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount !== 1) return null;
  const text = sel.toString().trim();
  if (!text) return null;
  const range = sel.getRangeAt(0);
  const node = range.commonAncestorContainer;
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
  if (!el || !root.contains(el)) return null;
  const toolCall = el.closest<HTMLElement>(".call[data-call]");
  if (toolCall && toolCall.contains(range.startContainer) && toolCall.contains(range.endContainer)) {
    const source = toolCall.dataset.quoteSource || t("chat.selected_text");
    return { kind: "tool", source, text, range };
  }
  const sayCard = el.closest<HTMLElement>('.call[data-k="say"][data-done]');
  if (!sayCard) return null;
  const think = el.closest<HTMLElement>("details.think");
  if (think && think.contains(range.startContainer) && think.contains(range.endContainer)) {
    return { kind: "thinking", source: t("chat.thinking"), text, range };
  }
  const txt = el.closest<HTMLElement>(".txt");
  const itemId = sayCard.closest<HTMLElement>("[data-item]")?.dataset.item;
  if (txt && itemId && txt.contains(range.startContainer) && txt.contains(range.endContainer)) {
    return { kind: "reply", itemId, text, range };
  }
  return null;
}

function positionOf(range: Range, fallback: HTMLElement): SelectionAt {
  const rect = typeof range.getBoundingClientRect === "function" ? range.getBoundingClientRect() : fallback.getBoundingClientRect();
  return { x: rect.left, top: rect.top, bottom: rect.bottom, floor: scrollerTop(fallback), text: range.toString().trim() };
}

function useSelectionDismiss(open: boolean, clear: () => void) {
  useEffect(() => {
    if (!open) return;
    const gone = () => {
      const sel = document.getSelection();
      if (!sel || sel.isCollapsed) clear();
    };
    const stops = [
      listenAction(document, "selectionchange", { action: "reply.selection.bar", listener: gone }),
      listenAction(window, "scroll", { action: "reply.selection.bar", listener: clear }, true),
    ];
    return () => stops.forEach((stop) => stop());
  }, [open, clear]);
}

/** Where the floating bar for a selection inside `box` belongs, once a pointer
 *  selection there has settled; null while there is none. */
export function useSelectionBar(box: RefObject<HTMLElement | null>, read: (box: HTMLElement) => string) {
  const [at, setAt] = useState<SelectionAt | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clear = useCallback(() => { clearTimeout(timer.current); setAt(null); }, []);
  useSelectionDismiss(!!at, clear);
  useEffect(() => () => clearTimeout(timer.current), []);
  const settle = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const el = box.current;
      const text = el ? read(el) : "";
      if (!text) { setAt(null); return; }
      const range = document.getSelection()!.getRangeAt(0);
      setAt({ ...positionOf(range, el!), text });
    }, 120);
  }, [box, read]);
  return { at, settle, clear };
}

export interface FlowBarState {
  at: SelectionAt;
  source: string;
  kind: "tool" | "thinking";
}

/** Floating selection bar for settled tool outputs, diffs, and thinking blocks
 *  inside `.flow`; callers invoke `settle` from JSX `onMouseUp`, matching
 *  `useSelectionBar` so no pointer listener stays attached globally. */
export function useFlowSelectionBar(flow: RefObject<HTMLElement | null>, active: boolean) {
  const [picked, setPicked] = useState<FlowBarState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clear = useCallback(() => { clearTimeout(timer.current); setPicked(null); }, []);

  useEffect(() => {
    if (!active) clear();
  }, [active, clear]);

  const settle = useCallback(() => {
    if (!active) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const el = flow.current;
      const found = el ? readFlowSelection(el) : null;
      if (!found || found.kind === "reply") { setPicked(null); return; }
      setPicked({ at: { ...positionOf(found.range, el!), text: found.text }, source: found.source, kind: found.kind });
    }, 120);
  }, [active, flow]);

  useSelectionDismiss(!!picked, clear);
  useEffect(() => () => clearTimeout(timer.current), []);
  return { picked, settle, clear };
}
