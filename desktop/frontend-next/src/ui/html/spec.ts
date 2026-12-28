import type { Tool } from "../../port/wire";

export const HTML_TOOL = "render_html";
export const HTML_ACTION_ID = "html_input";
export const MAX_HTML_BYTES = 262144;
export const MAX_INPUT_BYTES = 16384;
export const MIN_HEIGHT = 80;
export const MAX_HEIGHT = 1600;
export const DEFAULT_HEIGHT = 320;

export const CDN_ALLOWLIST = [
  "https://cdn.jsdelivr.net",
  "https://cdnjs.cloudflare.com",
  "https://unpkg.com",
  "https://esm.sh",
] as const;

export type HtmlThemeMode = "auto" | "standalone";

export interface HtmlCanvasSpec {
  title: string;
  html: string;
  height?: number;
  returnInput: boolean;
  themeMode: HtmlThemeMode;
  allowCdn: boolean;
}

export interface HtmlCanvasCall {
  spec: HtmlCanvasSpec;
  htmlId: string;
  nonblocking: boolean;
  callId: string;
}

export function clampHeight(h: number): number {
  if (!Number.isFinite(h)) return DEFAULT_HEIGHT;
  return Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.round(h)));
}

export function parseHtmlSpec(raw: unknown): HtmlCanvasSpec | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.title !== "string" || typeof obj.html !== "string") return null;
  const title = obj.title.trim();
  if (!title || !obj.html.trim()) return null;
  if (new TextEncoder().encode(obj.html).length > MAX_HTML_BYTES) return null;
  const themeMode: HtmlThemeMode = obj.theme_mode === "standalone" ? "standalone" : "auto";
  const height = typeof obj.height === "number" && obj.height !== 0 ? clampHeight(obj.height) : undefined;
  return {
    title,
    html: obj.html,
    height,
    returnInput: obj.return_input === true,
    themeMode,
    allowCdn: obj.allow_cdn === true,
  };
}

function parseOutputMeta(output: string | undefined): { htmlId: string; nonblocking: boolean } {
  if (!output) return { htmlId: "", nonblocking: false };
  try {
    const parsed = JSON.parse(output) as { html_id?: unknown; nonblocking?: unknown };
    if (typeof parsed.html_id === "string") {
      return { htmlId: parsed.html_id, nonblocking: parsed.nonblocking === true };
    }
  } catch {
    /* plain-text output format */
  }
  const match = output.match(/^html_id:\s*(\S+)/m);
  return { htmlId: match?.[1] ?? "", nonblocking: false };
}

export function htmlOfTool(tool: Tool): HtmlCanvasCall | null {
  if (!tool || tool.err || tool.output === undefined) return null;
  let rawArgs: unknown = null;
  if (tool.name === HTML_TOOL) {
    try {
      rawArgs = JSON.parse(tool.args || "");
    } catch {
      return null;
    }
  } else if (tool.name === "use_capability") {
    if (tool.resolvedName && tool.resolvedName !== HTML_TOOL) return null;
    try {
      const proxy = JSON.parse(tool.args || "") as { action?: string; capability_id?: string; arguments?: unknown };
      if (String(proxy.action || "").trim().toLowerCase() !== "call") return null;
      if (String(proxy.capability_id || "").trim() !== `tool:${HTML_TOOL}`) return null;
      rawArgs = proxy.arguments;
    } catch {
      return null;
    }
  } else {
    return null;
  }
  const spec = parseHtmlSpec(rawArgs);
  if (!spec) return null;
  const meta = parseOutputMeta(tool.output);
  const callId = tool.id ?? "";
  const htmlId = meta.htmlId || (callId ? `html-${callId}` : "html-canvas");
  return { spec, htmlId, nonblocking: meta.nonblocking, callId };
}
