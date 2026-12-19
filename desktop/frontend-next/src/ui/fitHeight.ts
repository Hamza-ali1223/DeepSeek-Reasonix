import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";

// The floor is one line: under an interface zoom scrollHeight is not in the
// units the height written back is, and a smaller number squeezes the box shut.
// A placeholder is not content, so an empty box is one line whatever it wraps to.
export function useFitHeight(box: RefObject<HTMLTextAreaElement | null>, text: string, beforeFit?: (el: HTMLTextAreaElement) => void, room?: (el: HTMLTextAreaElement) => number) {
  const lineRef = useRef<number>(0);
  const prevTextRef = useRef<string | null>(null);

  const fit = useCallback((forceMeasure = false) => {
    const el = box.current;
    if (!el) return;
    beforeFit?.(el);
    if (forceMeasure || lineRef.current <= 0) {
      lineRef.current = parseFloat(getComputedStyle(el).lineHeight) || 22;
    }
    const line = lineRef.current;
    const prev = prevTextRef.current;
    prevTextRef.current = text;

    if (!text) {
      el.style.height = `${line}px`;
      const left = room?.(el);
      if (left !== undefined && left < el.offsetHeight) el.style.height = `${Math.max(line, left)}px`;
      return;
    }

    // Forward typing can only grow height; skip the height="auto" reflow reset
    // unless text shrank, width changed, or a caller constrains available room.
    const grew = !forceMeasure && !room && prev !== null && prev.length > 0 && text.length > prev.length && text.startsWith(prev);
    if (grew) {
      if (el.scrollHeight > el.clientHeight) {
        el.style.height = `${Math.max(line, el.scrollHeight)}px`;
      }
      return;
    }

    // While a large draft still overflows its CSS max-height, deleting characters
    // cannot shrink the rendered box; skip the height="auto" collapse reflow.
    if (!forceMeasure && !room && prev !== null && text.length < prev.length && el.scrollHeight > el.clientHeight + 1) {
      return;
    }

    el.style.height = "auto";
    el.style.height = `${Math.max(line, el.scrollHeight)}px`;
    const left = room?.(el);
    if (left !== undefined && left < el.offsetHeight) el.style.height = `${Math.max(line, left)}px`;
  }, [box, text, beforeFit, room]);

  const fitRef = useRef(fit);
  fitRef.current = fit;

  useLayoutEffect(() => { fit(false); }, [fit]);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let width = el.getBoundingClientRect().width;
    const onResize = () => fitRef.current(true);
    const observer = new ResizeObserver(([entry]) => {
      const next = entry?.contentRect.width ?? width;
      if (Math.abs(next - width) < 0.5) return;
      width = next;
      fitRef.current(true);
    });
    observer.observe(el);
    window.addEventListener("resize", onResize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [box]);
}
