import { CDN_ALLOWLIST, MAX_HEIGHT, MIN_HEIGHT, type HtmlThemeMode } from "./spec";

export interface StudioThemeTokens {
  theme: "light" | "dark";
  bg: string;
  surface: string;
  ink: string;
  muted: string;
  border: string;
  accent: string;
  brand: string;
  fontSans: string;
  fontMono: string;
}

const LIGHT_DEFAULTS: StudioThemeTokens = {
  theme: "light",
  bg: "#FAFAF8",
  surface: "#FFFFFF",
  ink: "#1A1A18",
  muted: "#6B6B66",
  border: "#E5E5E0",
  accent: "#D97706",
  brand: "#2563EB",
  fontSans: "Inter, system-ui, -apple-system, sans-serif",
  fontMono: "ui-monospace, SFMono-Regular, Menlo, monospace",
};

const DARK_DEFAULTS: StudioThemeTokens = {
  theme: "dark",
  bg: "#161618",
  surface: "#1E1E21",
  ink: "#ECECE8",
  muted: "#9A9A94",
  border: "#2E2E32",
  accent: "#F59E0B",
  brand: "#60A5FA",
  fontSans: "Inter, system-ui, -apple-system, sans-serif",
  fontMono: "ui-monospace, SFMono-Regular, Menlo, monospace",
};

export function readStudioThemeTokens(): StudioThemeTokens {
  const isDark = typeof document !== "undefined" && document.documentElement.dataset.theme === "dark";
  const fb = isDark ? DARK_DEFAULTS : LIGHT_DEFAULTS;
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return fb;
  const cs = getComputedStyle(document.documentElement);
  const pick = (names: string[], fallback: string) => {
    for (const name of names) {
      const val = cs.getPropertyValue(name).trim();
      if (val) return val;
    }
    return fallback;
  };
  return {
    theme: isDark ? "dark" : "light",
    bg: pick(["--surface", "--bg", "--page"], fb.bg),
    surface: pick(["--raised", "--surface", "--panel"], fb.surface),
    ink: pick(["--text", "--fg", "--ink"], fb.ink),
    muted: pick(["--dim", "--muted", "--ghost"], fb.muted),
    border: pick(["--line", "--border"], fb.border),
    accent: pick(["--accent"], fb.accent),
    brand: pick(["--brand", "--net"], fb.brand),
    fontSans: pick(["--sans"], fb.fontSans),
    fontMono: pick(["--mono"], fb.fontMono),
  };
}

export function buildCsp(allowCdn: boolean): string {
  const cdn = allowCdn ? ` ${CDN_ALLOWLIST.join(" ")}` : "";
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline'${cdn}`,
    `style-src 'unsafe-inline'${cdn}`,
    "img-src data:",
    `font-src data:${cdn}`,
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join("; ");
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function safeJsonForScript(v: unknown): string {
  return JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

function tokenCssVars(tokens: StudioThemeTokens): string {
  return [
    `--rx-bg:${tokens.bg}`,
    `--rx-surface:${tokens.surface}`,
    `--rx-ink:${tokens.ink}`,
    `--rx-muted:${tokens.muted}`,
    `--rx-border:${tokens.border}`,
    `--rx-accent:${tokens.accent}`,
    `--rx-brand:${tokens.brand}`,
    `--rx-font-sans:${tokens.fontSans}`,
    `--rx-font-mono:${tokens.fontMono}`,
  ].join(";");
}

function buildBootstrapHead(opts: {
  nonce: string;
  themeMode: HtmlThemeMode;
  allowCdn: boolean;
  returnInput: boolean;
  tokens: StudioThemeTokens;
}): string {
  const csp = buildCsp(opts.allowCdn);
  const autoLayer =
    opts.themeMode === "auto"
      ? `@layer reasonix-base{:where(html,body){background:var(--rx-bg);color:var(--rx-ink);font-family:var(--rx-font-sans);color-scheme:${opts.tokens.theme};margin:0;}}`
      : "";
  const styleTag = `<style data-reasonix-bootstrap>:root{${tokenCssVars(opts.tokens)};color-scheme:${opts.tokens.theme};}${autoLayer}</style>`;
  const bridgeSnippet = opts.returnInput
    ? `window.reasonix=Object.freeze({sendInput:function(data,label){try{parent.postMessage({type:"reasonix:html-input",nonce:N,data:data,label:typeof label==="string"?label:""},"*");}catch(_){}}});`
    : "";
  const scriptTag =
    `<script data-reasonix-bootstrap>(function(){` +
    `var N=${safeJsonForScript(opts.nonce)};` +
    `var MIN=${MIN_HEIGHT},MAX=${MAX_HEIGHT},MODE=${safeJsonForScript(opts.themeMode)};` +
    `function applyTheme(t){if(!t||typeof t!=="object")return;var r=document.documentElement;` +
    `if(t.theme==="light"||t.theme==="dark"){r.setAttribute("data-theme",t.theme);r.style.colorScheme=t.theme;}` +
    `var map={bg:"--rx-bg",surface:"--rx-surface",ink:"--rx-ink",muted:"--rx-muted",border:"--rx-border",accent:"--rx-accent",brand:"--rx-brand",fontSans:"--rx-font-sans",fontMono:"--rx-font-mono"};` +
    `for(var k in map){if(typeof t[k]==="string"&&t[k])r.style.setProperty(map[k],t[k]);}}` +
    `applyTheme(${safeJsonForScript(opts.tokens)});` +
    `window.addEventListener("message",function(e){var d=e&&e.data;if(!d||d.nonce!==N)return;if(d.type==="reasonix:html-theme")applyTheme(d.tokens);});` +
    `window.addEventListener("keydown",function(e){if(e&&e.key==="Escape"){try{parent.postMessage({type:"reasonix:html-escape",nonce:N},"*");}catch(_){}}});` +
    bridgeSnippet +
    `var lastH=0,streak=0,locked=false;` +
    `function measure(){if(locked)return;var b=document.body,e=document.documentElement;if(!b||!e)return;` +
    `var h=Math.max(b.scrollHeight,b.offsetHeight,e.scrollHeight);` +
    `if(!Number.isFinite(h)||h<=0)return;` +
    `var clamped=Math.max(MIN,Math.min(MAX,Math.ceil(h)));` +
    `var winH=window.innerHeight||0;` +
    `if(lastH>0&&clamped>lastH&&winH>0&&Math.abs(clamped-winH)<=4){streak++;if(streak>=3){locked=true;return;}}else if(clamped<=lastH){streak=0;}` +
    `if(clamped!==lastH){lastH=clamped;try{parent.postMessage({type:"reasonix:html-resize",nonce:N,height:clamped},"*");}catch(_){}}}` +
    `function startObserver(){measure();if(typeof ResizeObserver==="function"&&document.body){var ro=new ResizeObserver(function(){measure();});ro.observe(document.body);ro.observe(document.documentElement);}}` +
    `if(document.readyState==="loading"){document.addEventListener("DOMContentLoaded",startObserver);}else{startObserver();}` +
    `window.addEventListener("load",measure);` +
    `})();</script>`;
  return `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escapeAttr(csp)}">${styleTag}${scriptTag}`;
}

interface ScanResult {
  htmlTagEnd: number;
  headTagEnd: number;
  headCloseStart: number;
}

// Walks HTML tokens while skipping comments, <script>, <style>, and <template>
// bodies so literal "</head>" or "<head>" inside script/template text never
// misplaces CSP or corrupts script contents.
function scanDocumentStructure(html: string): ScanResult {
  const lower = html.toLowerCase();
  const len = html.length;
  let i = 0;
  let htmlTagEnd = -1;
  let headTagEnd = -1;
  let headCloseStart = -1;

  while (i < len) {
    const lt = lower.indexOf("<", i);
    if (lt === -1) break;

    if (lower.startsWith("<!--", lt)) {
      const end = lower.indexOf("-->", lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (lower.startsWith("<!doctype", lt) || lower.startsWith("<!", lt) || lower.startsWith("<?", lt)) {
      const gt = lower.indexOf(">", lt + 2);
      i = gt === -1 ? len : gt + 1;
      continue;
    }

    const gt = findTagEnd(html, lt + 1);
    if (gt === -1) break;
    const rawTag = lower.slice(lt + 1, gt).trim();

    const isClose = rawTag.startsWith("/");
    const nameMatch = (isClose ? rawTag.slice(1) : rawTag).match(/^([a-z0-9-]+)/);
    const tagName = nameMatch ? nameMatch[1] : "";

    if (!isClose && (tagName === "script" || tagName === "style" || tagName === "template")) {
      const closeNeedle = `</${tagName}`;
      const closePos = lower.indexOf(closeNeedle, gt + 1);
      if (closePos === -1) {
        i = len;
      } else {
        const closeGt = lower.indexOf(">", closePos + closeNeedle.length);
        i = closeGt === -1 ? len : closeGt + 1;
      }
      continue;
    }

    if (!isClose && tagName === "html" && htmlTagEnd === -1) {
      htmlTagEnd = gt + 1;
    } else if (!isClose && tagName === "head" && headTagEnd === -1) {
      headTagEnd = gt + 1;
    } else if (isClose && tagName === "head" && headCloseStart === -1) {
      headCloseStart = lt;
    }

    i = gt + 1;
  }

  return { htmlTagEnd, headTagEnd, headCloseStart };
}

function findTagEnd(html: string, start: number): number {
  let quote = "";
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

export function assembleHtmlDocument(opts: {
  html: string;
  title: string;
  nonce: string;
  themeMode: HtmlThemeMode;
  allowCdn: boolean;
  returnInput: boolean;
  tokens: StudioThemeTokens;
}): string {
  const bootstrap = buildBootstrapHead(opts);
  const scan = scanDocumentStructure(opts.html);

  if (scan.headTagEnd !== -1) {
    return opts.html.slice(0, scan.headTagEnd) + bootstrap + opts.html.slice(scan.headTagEnd);
  }
  if (scan.htmlTagEnd !== -1) {
    return opts.html.slice(0, scan.htmlTagEnd) + `<head>${bootstrap}</head>` + opts.html.slice(scan.htmlTagEnd);
  }
  return (
    `<!doctype html><html data-theme="${opts.tokens.theme}"><head>${bootstrap}` +
    `<title>${escapeText(opts.title)}</title></head><body>${opts.html}</body></html>`
  );
}
