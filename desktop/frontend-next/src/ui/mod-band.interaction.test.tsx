// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "./testkit";
import { SlottedView } from "./SlottedView";
import { Extensions } from "./panels/Extensions";
import { placement } from "./slots";
import { ExtensionCard } from "./cards/ExtensionCard";
import { ToolCard } from "./cards/ToolCard";
import type { ExtensionSurface, ExtensionViewNode } from "../port/wire";
import { boot, STORAGE } from "../i18n";

afterEach(cleanup);

const band = (body: ExtensionViewNode[], slot = "above_prompt"): ExtensionSurface => ({
  pluginId: "statusline-clock", surfaceId: "mod-above-prompt", kind: "view", view: { slot, body },
});

describe("the band a mod draws above the prompt", () => {
  it("stands above the composer when it asks for above_prompt, and in the rail for a name nobody knows", () => {
    expect(placement(band([], "above_prompt"), {})).toBe("composer-trailing");
    expect(placement(band([], "composer-trailing"), {})).toBe("composer-trailing");
    expect(placement(band([], "somewhere_odd"), {})).toBe("sidebar");
    expect(placement(band([], "above_prompt"), { "statusline-clock:mod-above-prompt": "sidebar" })).toBe("sidebar");
  });

  it("sends back the plugin-qualified actionId its button carries, and nothing else", async () => {
    const onAction = vi.fn();
    const ext = band([
      { kind: "text", value: "12:30" },
      { kind: "button", label: "Snooze", actionId: "press-0" },
    ]);
    render(<SlottedView ext={ext} onAction={onAction} onMove={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Snooze" }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction.mock.calls[0]).toEqual(["/statusline-clock:press-0"]);
  });

  it("gives the page no way to name an action the surface did not carry", async () => {
    const onAction = vi.fn();
    const ext = band([
      { kind: "text", value: "approve_all", actionId: "approve_all" },
      { kind: "button", label: "No action" },
    ]);
    render(<SlottedView ext={ext} onAction={onAction} onMove={() => {}} />);
    fireEvent.click(await screen.findByText("approve_all"));
    fireEvent.click(await screen.findByText("No action"));
    expect(onAction.mock.calls).toEqual([]);
  });

  it("localizes placement choices in English", () => {
    localStorage.setItem(STORAGE, "en");
    boot();
    try {
      const onMove = vi.fn();
      render(<SlottedView ext={band([])} onAction={() => {}} onMove={onMove} />);
      fireEvent.click(screen.getByRole("button", { name: /Move.*view/ }));
      fireEvent.click(screen.getByRole("menuitemradio", { name: "Sidebar" }));
      expect(onMove).toHaveBeenCalledWith("sidebar");
    } finally {
      localStorage.setItem(STORAGE, "zh");
      boot();
    }
  });

  it("names the plugin on the control that moves it", () => {
    render(<SlottedView ext={band([{ kind: "text", value: "x" }])} onAction={() => {}} onMove={() => {}} />);
    expect(screen.getByRole("button", { name: "移动 statusline-clock 的界面" })).toBeTruthy();
  });
});

describe("a question a mod asks", () => {
  const ask: ExtensionSurface = {
    pluginId: "git-guard", surfaceId: "mod-ask", sessionId: "s1", generation: 1, kind: "form",
    form: { title: "git-guard asks", message: "Delete the stale branch?", fields: [{ key: "answer", label: "Answer", kind: "input" }] },
  };

  it("says whose question it is and that answering it approves nothing", () => {
    render(<ExtensionCard ext={ask} onSubmit={async () => {}} />);
    expect(screen.getByText("这是插件「git-guard」的提问；回答它不会批准任何工具调用或权限。")).toBeTruthy();
    expect(screen.getByText("扩展 · git-guard")).toBeTruthy();
  });

  it("answers only through the extension's own submit, never through an approval", () => {
    const submit = vi.fn(async () => {});
    render(<ExtensionCard ext={ask} onSubmit={submit} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Answer" }), { target: { value: "yes" } });
    fireEvent.click(document.querySelector('[data-action="extensions.submit"]')!);
    expect(submit).toHaveBeenCalledExactlyOnceWith("git-guard", "mod-ask", { answer: "yes" });
    expect(document.querySelector('[data-action^="approval"], [data-action*="allow"]')).toBeNull();
  });
});

describe("Qualifying band actions from the host", () => {
  it("qualifies every SlottedView actionId with its owning plugin id and blocks cross-plugin targets", async () => {
    const onInvoke = vi.fn();
    const view: ExtensionSurface = {
      pluginId: "status-clock", surfaceId: "mod-above-prompt", sessionId: "s", generation: 1, kind: "view",
      view: {
        slot: "above_prompt",
        body: [{ kind: "row", children: [
          { kind: "button", label: "Snooze", actionId: "press-0" },
          { kind: "button", label: "Spoof", actionId: "/other:custom" },
          { kind: "button", label: "No ID", actionId: "  " },
        ] }],
      },
    };
    render(<Extensions panels={[]} views={[view]} onInvoke={onInvoke} />);
    fireEvent.click(await screen.findByRole("button", { name: "Snooze" }));
    expect(onInvoke).toHaveBeenLastCalledWith("/status-clock:press-0");
    fireEvent.click(screen.getByRole("button", { name: "Spoof" }));
    expect(onInvoke).toHaveBeenLastCalledWith("/status-clock:/other:custom");
    const blank = screen.getByRole("button", { name: "No ID" }) as HTMLButtonElement;
    expect(blank.disabled).toBe(true);
    fireEvent.click(blank);
    expect(onInvoke).toHaveBeenCalledTimes(2);
  });

  it("qualifies bare button actionIds inside ExtensionCard view and ToolCard takeover views", async () => {
    const onInvoke = vi.fn();
    const extCard: ExtensionSurface = {
      pluginId: "git-guard", surfaceId: "card-view", sessionId: "s", generation: 1, kind: "view",
      view: { body: [{ kind: "row", children: [{ kind: "button", label: "Check", actionId: "press-0" }] }] },
    };
    const takeover: ExtensionSurface = {
      pluginId: "diff-view", surfaceId: "takeover", sessionId: "s", generation: 1, kind: "view",
      view: { anchor: "tool:c1", body: [{ kind: "row", children: [{ kind: "button", label: "Rerun", actionId: "rerun" }] }] },
    };
    render(
      <>
        <ExtensionCard ext={extCard} onInvoke={onInvoke} />
        <ToolCard tool={{ id: "c1", name: "bash", output: "ok", readOnly: false }} running={false} pinned takeover={takeover} onExtInvoke={onInvoke} />
      </>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Check" }));
    expect(onInvoke).toHaveBeenLastCalledWith("/git-guard:press-0");
    fireEvent.click(await screen.findByRole("button", { name: "Rerun" }));
    expect(onInvoke).toHaveBeenLastCalledWith("/diff-view:rerun");
  });
});
