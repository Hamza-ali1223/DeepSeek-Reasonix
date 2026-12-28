import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { t } from "../../i18n";
import { host } from "../../port/host";
import type { SurfaceActionPort } from "../../port/surface";
import type { Tool } from "../../port/wire";
import {
  htmlCanvasAutoCdn,
  htmlCanvasMode,
  onHtmlCanvasAutoCdnChange,
  onHtmlCanvasModeChange,
} from "../../state/htmlCanvasPrefs";
import { assembleHtmlDocument, readStudioThemeTokens } from "./assemble";
import { HtmlCanvasContext } from "./context";
import {
  CDN_ALLOWLIST,
  clampHeight,
  DEFAULT_HEIGHT,
  HTML_ACTION_ID,
  htmlOfTool,
  MAX_INPUT_BYTES,
  type HtmlCanvasCall,
} from "./spec";
import "./HtmlCanvasCard.css";

const measuredHeights = new Map<string, number>();
const INPUT_THROTTLE_MS = 400;

export function resetMeasuredHeightsForTest(): void {
  measuredHeights.clear();
}

function makeNonce(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().replace(/-/g, "");
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

function safeFileName(title: string): string {
  const base = title.toLowerCase().replace(/[^a-z0-9-_]+/g, "-").replace(/^-+|-+$/g, "");
  return `${base || "canvas"}.html`;
}

export function HtmlCanvasChip({ call, onOpen }: { call: HtmlCanvasCall; onOpen: () => void }) {
  return (
    <button
      type="button"
      className="html-chip"
      data-action="html.open-side-pane"
      data-html-id={call.htmlId}
      onClick={onOpen}
    >
      <span className="html-chip-badge">HTML</span>
      <span>{call.spec.title}</span>
    </button>
  );
}

export interface HtmlCanvasCardProps {
  call: HtmlCanvasCall;
  port?: Partial<SurfaceActionPort>;
  docked?: boolean;
}

export function HtmlCanvasCard({ call, port, docked = false }: HtmlCanvasCardProps) {
  const { workspaceTrusted } = useContext(HtmlCanvasContext);
  const autoCdn = useSyncExternalStore(onHtmlCanvasAutoCdnChange, htmlCanvasAutoCdn, htmlCanvasAutoCdn);
  const [cdnApproved, setCdnApproved] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);
  const [copied, setCopied] = useState(false);
  const [receipt, setReceipt] = useState<{ state: "sent" | "error"; text: string } | null>(null);
  const [height, setHeight] = useState<number>(() => {
    const cached = measuredHeights.get(call.htmlId);
    if (cached) return cached;
    return call.spec.height ? clampHeight(call.spec.height) : DEFAULT_HEIGHT;
  });

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const lastSubmitAt = useRef(0);
  const submitting = useRef(false);
  const growthStreak = useRef(0);
  const prevHeight = useRef(height);

  const cdnActive = call.spec.allowCdn && (cdnApproved || (autoCdn && workspaceTrusted));
  const nonce = useMemo(() => makeNonce(), [call.htmlId, reloadCount, cdnActive]);
  const tokensRef = useRef(readStudioThemeTokens());

  const srcDoc = useMemo(
    () =>
      assembleHtmlDocument({
        html: call.spec.html,
        title: call.spec.title,
        nonce,
        themeMode: call.spec.themeMode,
        allowCdn: cdnActive,
        returnInput: call.spec.returnInput,
        tokens: tokensRef.current,
      }),
    [call.spec.html, call.spec.title, call.spec.themeMode, call.spec.returnInput, nonce, cdnActive],
  );

  // Sync live theme / theme-pack changes into mounted iframe without reload.
  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    let raf = 0;
    const send = () => {
      const next = readStudioThemeTokens();
      tokensRef.current = next;
      const win = iframeRef.current?.contentWindow;
      if (win) {
        try {
          win.postMessage({ type: "reasonix:html-theme", nonce, tokens: next }, "*");
        } catch {
          /* ignore detached frame */
        }
      }
    };
    const postTokens = () => {
      send();
      if (typeof requestAnimationFrame === "function") {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(send);
      }
    };
    const rootObserver = new MutationObserver(postTokens);
    rootObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-pack", "data-contrast", "style"],
    });
    const headObserver = new MutationObserver(postTokens);
    headObserver.observe(document.head, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(raf);
      rootObserver.disconnect();
      headObserver.disconnect();
    };
  }, [nonce]);

  const handleSendInput = useCallback(
    async (data: unknown, label: string) => {
      if (!call.spec.returnInput) return;
      const now = Date.now();
      if (submitting.current || now - lastSubmitAt.current < INPUT_THROTTLE_MS) return;

      const payloadObj = label ? { data, label } : { data };
      let serialized = "";
      try {
        serialized = JSON.stringify(payloadObj);
      } catch {
        setReceipt({ state: "error", text: t("look.html_input_invalid") });
        return;
      }
      if (new TextEncoder().encode(serialized).length > MAX_INPUT_BYTES) {
        setReceipt({ state: "error", text: t("look.html_input_too_large") });
        return;
      }
      if (!port?.surfaceAction || !port?.surfaceActionState || !call.callId) {
        setReceipt({ state: "error", text: t("look.html_input_unavailable") });
        return;
      }

      submitting.current = true;
      lastSubmitAt.current = now;
      try {
        const state = await port.surfaceActionState(call.callId);
        await port.surfaceAction({
          action: {
            surfaceId: state.action.surfaceId || call.htmlId,
            sessionId: state.action.sessionId,
            callId: call.callId,
            actionId: HTML_ACTION_ID,
            requestId: `req-${makeNonce().slice(0, 12)}`,
            values: payloadObj,
          },
          delivery: "queue",
        });
        setReceipt({
          state: "sent",
          text: label ? t("look.html_input_sent_label", { label }) : t("look.html_input_sent"),
        });
      } catch {
        setReceipt({ state: "error", text: t("look.html_input_failed") });
      } finally {
        submitting.current = false;
      }
    },
    [call.callId, call.htmlId, call.spec.returnInput, port],
  );

  // Strict postMessage handler: verify exact iframe source + per-render nonce.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frameWin = iframeRef.current?.contentWindow;
      if (!frameWin || event.source !== frameWin) return;
      const msg = event.data;
      if (!msg || typeof msg !== "object" || msg.nonce !== nonce) return;

      if (msg.type === "reasonix:html-resize" && typeof msg.height === "number") {
        const next = clampHeight(msg.height);
        if (next > prevHeight.current) {
          growthStreak.current += 1;
          if (growthStreak.current > 6) return;
        } else {
          growthStreak.current = 0;
        }
        prevHeight.current = next;
        measuredHeights.set(call.htmlId, next);
        setHeight(next);
      } else if (msg.type === "reasonix:html-escape") {
        setExpanded(false);
      } else if (msg.type === "reasonix:html-input" && call.spec.returnInput) {
        void handleSendInput(msg.data, typeof msg.label === "string" ? msg.label.trim() : "");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [nonce, call.htmlId, call.spec.returnInput, handleSendInput]);

  const copyHtml = useCallback(() => {
    void navigator.clipboard?.writeText(call.spec.html).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }, [call.spec.html]);

  const saveHtml = useCallback(() => {
    const name = safeFileName(call.spec.title);
    const h = host();
    if (h?.saveText) {
      void h.saveText(name, call.spec.html);
      return;
    }
    const blob = new Blob([call.spec.html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }, [call.spec.html, call.spec.title]);

  const cardClass = [
    "html-card",
    docked && !expanded ? "html-card-docked" : "",
    expanded ? "html-card-expanded" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      {expanded && <div className="html-card-backdrop" data-action="html.expand" onClick={() => setExpanded(false)} />}
      <section
        className={cardClass}
        role={expanded ? "dialog" : "region"}
        aria-modal={expanded || undefined}
        aria-label={call.spec.title}
        tabIndex={expanded ? -1 : undefined}
        data-html-id={call.htmlId}
        data-action-keydown="html.expand"
        onKeyDown={(e) => {
          if (e.key === "Escape" && expanded) {
            e.stopPropagation();
            setExpanded(false);
          }
        }}
      >
        <header className="html-card-bar">
          <span className="html-card-title">{call.spec.title}</span>
          <div className="html-card-actions">
            <button type="button" className="html-card-btn" data-action="html.expand" onClick={() => setExpanded((v) => !v)}>
              {expanded ? t("look.html_collapse") : t("look.html_expand")}
            </button>
            <button type="button" className="html-card-btn" data-action="html.reload" onClick={() => setReloadCount((n) => n + 1)}>
              {t("look.html_reload")}
            </button>
            <button type="button" className="html-card-btn" data-action="html.copy" onClick={copyHtml}>
              {copied ? t("common.copied") : t("look.html_copy")}
            </button>
            <button type="button" className="html-card-btn" data-action="html.save" onClick={saveHtml}>
              {t("look.html_save")}
            </button>
            <button type="button" className="html-card-btn" data-action="html.source" aria-pressed={showSource} onClick={() => setShowSource((v) => !v)}>
              {showSource ? t("look.html_preview") : t("look.html_source")}
            </button>
          </div>
        </header>

        {call.spec.allowCdn && !cdnActive && (
          <div className="html-card-cdn" data-testid="html-cdn-gate">
            <div>
              <div>{t("look.html_cdn_prompt")}</div>
              <div className="html-card-cdn-hosts">{CDN_ALLOWLIST.join(" · ")}</div>
            </div>
            <button
              type="button"
              className="html-card-cdn-btn"
              data-action="html.allow-cdn"
              onClick={() => setCdnApproved(true)}
            >
              {t("look.html_load_cdn")}
            </button>
          </div>
        )}

        {showSource ? (
          <pre className="html-card-source"><code>{call.spec.html}</code></pre>
        ) : (
          <iframe
            key={`${call.htmlId}-${reloadCount}-${cdnActive ? "cdn" : "offline"}`}
            ref={iframeRef}
            className="html-card-frame"
            title={call.spec.title}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            srcDoc={srcDoc}
            style={docked || expanded ? undefined : { height: `${height}px` }}
          />
        )}

        {receipt && (
          <div className="html-card-receipt" role="status" data-state={receipt.state}>
            {receipt.text}
          </div>
        )}
      </section>
    </>
  );
}

function HtmlCanvasTranscriptItem({ call, port }: { call: HtmlCanvasCall; port?: Partial<SurfaceActionPort> }) {
  const mode = useSyncExternalStore(onHtmlCanvasModeChange, htmlCanvasMode, htmlCanvasMode);
  const { openInSidePane } = useContext(HtmlCanvasContext);
  if (mode === "side_pane" && openInSidePane) {
    return <HtmlCanvasChip call={call} onOpen={() => openInSidePane(call)} />;
  }
  return <HtmlCanvasCard call={call} port={port} />;
}

export function htmlCanvasTool(tool: Tool, running: boolean, port?: Partial<SurfaceActionPort>) {
  if (running) return undefined;
  const call = htmlOfTool(tool);
  if (!call) return undefined;
  return <HtmlCanvasTranscriptItem key={tool.id || call.htmlId} call={call} port={port} />;
}
