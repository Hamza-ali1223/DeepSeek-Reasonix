export type HtmlCanvasMode = "inline" | "side_pane";

const MODE_KEY = "rx-html-canvas-mode";
const AUTO_CDN_KEY = "rx-html-canvas-auto-cdn";

const modeListeners = new Set<() => void>();
const cdnListeners = new Set<() => void>();
let transientMode: HtmlCanvasMode | null = null;
let transientAutoCdn: boolean | null = null;

export function htmlCanvasMode(): HtmlCanvasMode {
  try {
    const raw = localStorage.getItem(MODE_KEY);
    if (raw === "inline" || raw === "side_pane") return raw;
    return transientMode ?? "inline";
  } catch {
    return transientMode ?? "inline";
  }
}

export function onHtmlCanvasModeChange(fn: () => void): () => void {
  modeListeners.add(fn);
  return () => {
    modeListeners.delete(fn);
  };
}

export function setHtmlCanvasMode(mode: HtmlCanvasMode): void {
  transientMode = mode;
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    /* keep the choice in memory when storage is unavailable */
  }
  modeListeners.forEach((fn) => fn());
}

export function htmlCanvasAutoCdn(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_CDN_KEY);
    if (raw === "on") return true;
    if (raw === "off") return false;
    return transientAutoCdn ?? false;
  } catch {
    return transientAutoCdn ?? false;
  }
}

export function onHtmlCanvasAutoCdnChange(fn: () => void): () => void {
  cdnListeners.add(fn);
  return () => {
    cdnListeners.delete(fn);
  };
}

export function setHtmlCanvasAutoCdn(on: boolean): void {
  transientAutoCdn = on;
  try {
    localStorage.setItem(AUTO_CDN_KEY, on ? "on" : "off");
  } catch {
    /* keep the choice in memory when storage is unavailable */
  }
  cdnListeners.forEach((fn) => fn());
}
