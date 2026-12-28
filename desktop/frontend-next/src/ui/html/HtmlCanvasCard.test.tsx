// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  htmlCanvasMode,
  setHtmlCanvasAutoCdn,
  setHtmlCanvasMode,
} from "../../state/htmlCanvasPrefs";
import { HtmlCanvasContext } from "./context";
import { HtmlCanvasCard, htmlCanvasTool, resetMeasuredHeightsForTest } from "./HtmlCanvasCard";
import { CDN_ALLOWLIST, MAX_INPUT_BYTES, type HtmlCanvasCall } from "./spec";

function makeCall(overrides?: Partial<HtmlCanvasCall["spec"]>, meta?: Partial<HtmlCanvasCall>): HtmlCanvasCall {
  return {
    htmlId: meta?.htmlId ?? "html-abcdef123456",
    callId: meta?.callId ?? "call-1",
    nonblocking: meta?.nonblocking ?? true,
    spec: {
      title: "Interactive Widget",
      html: "<div>Hello</div>",
      returnInput: false,
      themeMode: "auto",
      allowCdn: false,
      ...overrides,
    },
  };
}

function extractNonce(iframe: HTMLIFrameElement): string {
  const srcdoc = iframe.getAttribute("srcdoc") ?? "";
  const match = srcdoc.match(/var N="([^"]+)"/);
  return match?.[1] ?? "";
}

describe("HtmlCanvasCard security, UX, and preferences", () => {
  beforeEach(() => {
    localStorage.clear();
    setHtmlCanvasMode("inline");
    setHtmlCanvasAutoCdn(false);
    resetMeasuredHeightsForTest();
    document.documentElement.dataset.theme = "light";
  });

  afterEach(() => {
    cleanup();
  });

  it("enforces sandbox='allow-scripts', referrerPolicy='no-referrer', and offline CSP by default", () => {
    const { container } = render(<HtmlCanvasCard call={makeCall()} />);
    const iframe = container.querySelector("iframe") as HTMLIFrameElement;
    expect(iframe).not.toBeNull();
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
    expect(iframe.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(iframe.getAttribute("sandbox")).not.toContain("allow-top-navigation");
    expect(iframe.getAttribute("sandbox")).not.toContain("allow-popups");
    expect(iframe.getAttribute("referrerpolicy")).toBe("no-referrer");
    const srcdoc = iframe.getAttribute("srcdoc") ?? "";
    expect(srcdoc).toContain("default-src 'none'");
    expect(srcdoc).toContain("connect-src 'none'");
    expect(srcdoc).toContain("img-src data:");
  });

  it("gates allow_cdn behind explicit click in untrusted workspaces and honors auto-allow only in trusted workspaces", () => {
    setHtmlCanvasAutoCdn(true);
    // Untrusted workspace must ignore auto-allow and stay offline until clicked.
    const { container, rerender } = render(
      <HtmlCanvasContext.Provider value={{ workspaceTrusted: false }}>
        <HtmlCanvasCard call={makeCall({ allowCdn: true })} />
      </HtmlCanvasContext.Provider>,
    );
    expect(screen.getByTestId("html-cdn-gate")).toBeTruthy();
    let iframe = container.querySelector("iframe") as HTMLIFrameElement;
    for (const host of CDN_ALLOWLIST) {
      expect(iframe.getAttribute("srcdoc")).not.toContain(host);
    }

    // Clicking the consent button enables the 4 CDN hosts while keeping connect-src 'none'.
    fireEvent.click(container.querySelector('[data-action="html.allow-cdn"]')!);
    iframe = container.querySelector("iframe") as HTMLIFrameElement;
    for (const host of CDN_ALLOWLIST) {
      expect(iframe.getAttribute("srcdoc")).toContain(host);
    }
    expect(iframe.getAttribute("srcdoc")).toContain("connect-src 'none'");

    // Trusted workspace with auto-allow ON skips the gate immediately.
    rerender(
      <HtmlCanvasContext.Provider value={{ workspaceTrusted: true }}>
        <HtmlCanvasCard call={makeCall({ allowCdn: true }, { htmlId: "html-trusted1" })} />
      </HtmlCanvasContext.Provider>,
    );
    expect(screen.queryByTestId("html-cdn-gate")).toBeNull();
  });

  it("rejects spoofed source/nonce, blocks input when return_input=false, enforces 16 KiB cap, and shows receipt on valid input", async () => {
    const surfaceActionState = vi.fn(async () => ({
      active: true,
      action: { sessionId: "sess-1", surfaceId: "html-abcdef123456", callId: "call-1", requestId: "", actionId: "", values: {} },
    }));
    const surfaceAction = vi.fn(async () => ({ itemId: "item-1", idempotent: false, disposition: "queued" }));
    const port = { surfaceActionState, surfaceAction };

    // When return_input=false, window.reasonix is absent and messages are ignored.
    const view1 = render(<HtmlCanvasCard call={makeCall({ returnInput: false })} port={port} />);
    const iframe1 = view1.container.querySelector("iframe") as HTMLIFrameElement;
    const nonce1 = extractNonce(iframe1);
    const fakeWin1 = {} as Window;
    Object.defineProperty(iframe1, "contentWindow", { value: fakeWin1, configurable: true });
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { source: fakeWin1, data: { type: "reasonix:html-input", nonce: nonce1, data: { x: 1 } } }));
    });
    expect(surfaceAction).not.toHaveBeenCalled();
    view1.unmount();

    // When return_input=true:
    const view2 = render(<HtmlCanvasCard call={makeCall({ returnInput: true })} port={port} />);
    const iframe2 = view2.container.querySelector("iframe") as HTMLIFrameElement;
    const nonce2 = extractNonce(iframe2);
    const frameWin = { postMessage: vi.fn() } as unknown as Window;
    Object.defineProperty(iframe2, "contentWindow", { value: frameWin, configurable: true });

    // Spoofed source rejected:
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { source: {} as Window, data: { type: "reasonix:html-input", nonce: nonce2, data: { ok: 1 } } }));
    });
    // Wrong nonce rejected:
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { source: frameWin, data: { type: "reasonix:html-input", nonce: "wrong", data: { ok: 1 } } }));
    });
    expect(surfaceAction).not.toHaveBeenCalled();

    // Oversized (>16 KiB) rejected with receipt error:
    act(() => {
      window.dispatchEvent(new MessageEvent("message", {
        source: frameWin,
        data: { type: "reasonix:html-input", nonce: nonce2, data: "x".repeat(MAX_INPUT_BYTES + 10) },
      }));
    });
    expect(surfaceAction).not.toHaveBeenCalled();
    expect(view2.container.querySelector(".html-card-receipt")?.getAttribute("data-state")).toBe("error");

    // Valid input submits via POST /surfaces/action and shows receipt; immediate duplicate is throttled.
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", {
        source: frameWin,
        data: { type: "reasonix:html-input", nonce: nonce2, data: { choice: "A" }, label: "Pick A" },
      }));
      window.dispatchEvent(new MessageEvent("message", {
        source: frameWin,
        data: { type: "reasonix:html-input", nonce: nonce2, data: { choice: "B" }, label: "Pick B" },
      }));
    });
    await waitFor(() => expect(surfaceAction).toHaveBeenCalledTimes(1));
    expect(view2.container.querySelector(".html-card-receipt")?.getAttribute("data-state")).toBe("sent");
    expect(view2.container.querySelector(".html-card-receipt")?.textContent).toContain("Pick A");
  });

  it("clamps resize, guards monotonic growth loop, closes fullscreen on Escape, syncs live theme, and remembers height on remount", async () => {
    const call = makeCall({}, { htmlId: "html-remembered" });
    const view = render(<HtmlCanvasCard call={call} />);
    const iframe = view.container.querySelector("iframe") as HTMLIFrameElement;
    const nonce = extractNonce(iframe);
    const postMessage = vi.fn();
    const frameWin = { postMessage } as unknown as Window;
    Object.defineProperty(iframe, "contentWindow", { value: frameWin, configurable: true });

    // Clamping + remembered height:
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { source: frameWin, data: { type: "reasonix:html-resize", nonce, height: 20 } }));
    });
    expect(iframe.style.height).toBe("80px");

    act(() => {
      window.dispatchEvent(new MessageEvent("message", { source: frameWin, data: { type: "reasonix:html-resize", nonce, height: 480 } }));
    });
    expect(iframe.style.height).toBe("480px");

    // Fullscreen open + Escape from iframe closes it:
    fireEvent.click(view.container.querySelector('[data-action="html.expand"]')!);
    expect(view.container.querySelector('[role="dialog"]')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { source: frameWin, data: { type: "reasonix:html-escape", nonce } }));
    });
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();

    // Live theme switch posts updated tokens to mounted iframe:
    act(() => {
      document.documentElement.dataset.theme = "dark";
    });
    await waitFor(() => expect(postMessage).toHaveBeenCalled());
    const lastThemeCall = postMessage.mock.calls.at(-1)?.[0] as { type: string; nonce: string; tokens: { theme: string } };
    expect(lastThemeCall.type).toBe("reasonix:html-theme");
    expect(lastThemeCall.nonce).toBe(nonce);
    expect(lastThemeCall.tokens.theme).toBe("dark");

    // Remounting restores remembered height (480px) without jump:
    view.unmount();
    const remount = render(<HtmlCanvasCard call={call} />);
    const iframeAfter = remount.container.querySelector("iframe") as HTMLIFrameElement;
    expect(iframeAfter.style.height).toBe("480px");
  });

  it("persists Inline vs Side-pane preference and opens chip in side pane", () => {
    setHtmlCanvasMode("side_pane");
    expect(htmlCanvasMode()).toBe("side_pane");
    expect(localStorage.getItem("rx-html-canvas-mode")).toBe("side_pane");

    const openInSidePane = vi.fn();
    const tool = {
      id: "call-side",
      name: "render_html",
      readOnly: true,
      args: JSON.stringify({ title: "Side Calculator", html: "<div>calc</div>" }),
      output: "html_id: html-side12345678\nDisplayed: Side Calculator",
    };
    const { container } = render(
      <HtmlCanvasContext.Provider value={{ workspaceTrusted: false, openInSidePane }}>
        {htmlCanvasTool(tool, false)}
      </HtmlCanvasContext.Provider>,
    );
    const chip = container.querySelector('[data-action="html.open-side-pane"]') as HTMLButtonElement;
    expect(chip).not.toBeNull();
    expect(chip.textContent).toContain("Side Calculator");
    fireEvent.click(chip);
    expect(openInSidePane).toHaveBeenCalledTimes(1);
    expect(openInSidePane.mock.calls[0][0].spec.title).toBe("Side Calculator");
  });
});
