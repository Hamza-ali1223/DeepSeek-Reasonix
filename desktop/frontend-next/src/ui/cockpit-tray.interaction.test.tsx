// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./testkit";
import { MockPort } from "../port/mock";
import type { Item } from "../state/session";
import { Composer } from "./Composer";
import { SayCard } from "./cards/SayCard";
import { useReplyActions } from "./reply";
import { deriveOrbitalLive, useOrbitalLive, type OrbitalLive } from "./orbitalLive";
import { FlowSelectionBar, useStageShortcut } from "./useCockpitKeys";
import { useFlowSelectionBar } from "./useSelectionBar";
import { KEYS, ShortcutsDialog } from "./KeysSheet";
import { t } from "../i18n";

Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect(40, 120, 100, 18);

afterEach(() => {
  document.getSelection()?.removeAllRanges();
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

function selectNode(node: Node, start = 0, end = node.textContent!.length) {
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const sel = document.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
}

describe("orbital live state and reference stability", () => {
  it("prioritizes waiting over running tools and maps tool categories", () => {
    const writeTool: Item = {
      t: "tool", id: "t1", running: true, children: [],
      tool: { id: "c1", name: "edit_file", args: "{}", readOnly: false },
    };
    const items: Item[] = [
      { t: "user", id: "u1", text: "hi" },
      { t: "say", id: "s1", text: "working", done: true },
      writeTool,
    ];
    expect(deriveOrbitalLive(items, false, false)).toEqual({ state: "idle" });
    expect(deriveOrbitalLive(items, true, false)).toEqual({ state: "write", activeSayId: "s1" });
    expect(deriveOrbitalLive(items, true, true)).toEqual({ state: "waiting", activeSayId: "s1" });
  });

  it("keeps the same OrbitalLive reference across streaming token deltas", () => {
    const seen: OrbitalLive[] = [];
    function Probe({ items }: { items: Item[] }) {
      seen.push(useOrbitalLive(items, true, false));
      return null;
    }
    const base: Item[] = [{ t: "user", id: "u1", text: "hi" }, { t: "say", id: "s1", text: "a", done: false }];
    const { rerender } = render(<Probe items={base} />);
    rerender(<Probe items={[{ t: "user", id: "u1", text: "hi" }, { t: "say", id: "s1", text: "ab", done: false }]} />);
    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe(seen[1]);
  });
});

describe("Composer + useReplyActions + ComposerTray integration", () => {
  function Integrated({ onSubmit, draftKey = "s1", onJumpToTurn }: { onSubmit: (text: string) => Promise<boolean>; draftKey?: string; onJumpToTurn?: (turn: number) => void }) {
    const [port] = useState(() => new MockPort());
    const sayItem: Extract<Item, { t: "say" }> = { t: "say", id: "say-7", text: "Keep cache prefix byte-stable.", done: true };
    const items: Item[] = [{ t: "user", id: "u-7", text: "Check cache", msgIndex: 2 }, sayItem];
    const { reply, quote } = useReplyActions({
      port,
      items,
      checkpoints: [{ turn: 7, msgIndex: 2, prompt: "Check cache", files: 0 }],
      running: false,
      submit: onSubmit,
      reloadSession: async () => {},
      onSettings: vi.fn(),
      onRunDetail: vi.fn(),
      onError: vi.fn(),
    });
    return (
      <>
        <SayCard item={sayItem} reply={reply} />
        <Composer
          port={port}
          status={null}
          running={false}
          quote={quote}
          draftKey={draftKey}
          shortcutsActive
          onJumpToTurn={onJumpToTurn}
          onSubmit={onSubmit}
          onChanged={vi.fn()}
          onError={vi.fn()}
        />
      </>
    );
  }

  it("preserves kernel turn identity, portals the editor without toggle bounce, blocks pinned-only empty sends, and resets on session switch", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(true);
    const onJumpToTurn = vi.fn();
    const { rerender } = render(<Integrated onSubmit={onSubmit} onJumpToTurn={onJumpToTurn} draftKey="session-a" />);

    await waitFor(() => expect(document.querySelector(".txt p")).toBeTruthy());
    await user.click(screen.getByRole("button", { name: t("chat.quote_into_the_composer") }));

    // Chip uses localized kernel turn 7 (not off-by-one Turn 8) and jumps to turn 7.
    const jumpBtn = await screen.findByRole("button", { name: t("composer.quoting_turn_n", { n: 7 }) });
    await user.click(jumpBtn);
    expect(onJumpToTurn).toHaveBeenCalledWith(7);

    // Editor opens portaled to document.body and closes cleanly on second click without bounce.
    const preview = screen.getByRole("button", { name: /Keep cache prefix/ });
    await user.click(preview);
    const dialog = screen.getByRole("dialog", { name: t("composer.edit_context") });
    expect(dialog.parentElement).toBe(document.body);
    await user.type(screen.getByLabelText(t("composer.context_note_label")), "preserve");
    await user.click(preview);
    expect(screen.queryByRole("dialog", { name: t("composer.edit_context") })).toBeNull();

    // Pin the quote, send a prompt, verify pinned chip survives and empty box cannot re-submit it.
    await user.click(screen.getByRole("button", { name: t("composer.pin_context") }));
    const box = screen.getByRole("combobox", { name: t("composer.task_input") });
    await user.click(box);
    await user.keyboard("verify invariant{Enter}");
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const sent = onSubmit.mock.calls[0]![0] as string;
    expect(sent).toContain("[Quoting the assistant reply from turn 7 — Note: preserve.]");
    expect(sent).toContain("> Keep cache prefix byte-stable.");

    expect(screen.getByRole("button", { name: t("composer.quoting_turn_n", { n: 7 }) })).toBeTruthy();
    await user.click(box);
    await user.keyboard("{Enter}");
    expect(onSubmit).toHaveBeenCalledTimes(1);

    // Switching sessions clears pinned quotes and expanded state.
    rerender(<Integrated onSubmit={onSubmit} onJumpToTurn={onJumpToTurn} draftKey="session-b" />);
    expect(screen.queryByRole("button", { name: t("composer.quoting_turn_n", { n: 7 }) })).toBeNull();
  });

  it("preserves staged chips on initial draftKey assignment ('' -> session-a) and clears them when switching sessions (session-a -> session-b)", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(true);
    const onJumpToTurn = vi.fn();
    const { rerender } = render(<Integrated onSubmit={onSubmit} onJumpToTurn={onJumpToTurn} draftKey="" />);

    await waitFor(() => expect(document.querySelector(".txt p")).toBeTruthy());
    await user.click(screen.getByRole("button", { name: t("chat.quote_into_the_composer") }));
    expect(await screen.findByRole("button", { name: t("composer.quoting_turn_n", { n: 7 }) })).toBeTruthy();

    rerender(<Integrated onSubmit={onSubmit} onJumpToTurn={onJumpToTurn} draftKey="session-a" />);
    expect(screen.getByRole("button", { name: t("composer.quoting_turn_n", { n: 7 }) })).toBeTruthy();

    rerender(<Integrated onSubmit={onSubmit} onJumpToTurn={onJumpToTurn} draftKey="session-b" />);
    expect(screen.queryByRole("button", { name: t("composer.quoting_turn_n", { n: 7 }) })).toBeNull();
  });

  it("expands via Ctrl+Shift+X inside composer and ignores Ctrl+Shift+X while typing in another input", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(true);
    render(
      <>
        <input aria-label="other-field" />
        <Integrated onSubmit={onSubmit} />
      </>,
    );
    const other = screen.getByLabelText("other-field");
    other.focus();
    fireEvent.keyDown(other, { key: "X", code: "KeyX", ctrlKey: true, shiftKey: true });
    expect(document.querySelector(".fmain[data-expanded]")).toBeNull();

    const box = screen.getByRole("combobox", { name: t("composer.task_input") });
    await user.click(box);
    fireEvent.keyDown(box, { key: "X", code: "KeyX", ctrlKey: true, shiftKey: true });
    expect(document.querySelector(".fmain[data-expanded]")).not.toBeNull();
  });
});

describe("useStageShortcut, FlowSelectionBar, and ShortcutsDialog guards", () => {
  function FlowHarness({ active = true, onStageReply, onStageSource }: { active?: boolean; onStageReply: (text: string, id: string) => void; onStageSource: (text: string, source: string, kind: "tool" | "thinking") => void }) {
    const flow = useRef<HTMLDivElement>(null);
    const bar = useFlowSelectionBar(flow, active);
    useStageShortcut({ active, flow, onStageReply, onStageSource });
    return (
      <>
        <input aria-label="search-box" />
        <div ref={flow} className="flow" onMouseUp={bar.settle}>
          <div data-item="say-settled">
            <div className="call" data-k="say" data-done="">
              <details className="think" open>
                <div className="tk">Settled reasoning note</div>
              </details>
              <div className="txt"><p>Settled reply text</p></div>
            </div>
          </div>
          <div data-item="say-live">
            <div className="call" data-k="say">
              <div className="txt"><p>Streaming reply text</p></div>
            </div>
          </div>
          <div data-item="user-1">
            <div className="call" data-k="me">
              <div className="txt"><p>User own message</p></div>
            </div>
          </div>
          <div data-item="tool-1">
            <div className="call" data-call="call-1" data-quote-source="Shell · git status">
              <pre className="term">modified: app.ts</pre>
            </div>
          </div>
        </div>
        <FlowSelectionBar picked={bar.picked} onClear={bar.clear} onStageSource={onStageSource} />
      </>
    );
  }

  it("stages settled replies and structured tool sources on Ctrl+L while blocking streaming replies, user bubbles, Settings-covered panes, and typingElsewhere", async () => {
    const onStageReply = vi.fn();
    const onStageSource = vi.fn();
    const { container, rerender } = render(<FlowHarness active onStageReply={onStageReply} onStageSource={onStageSource} />);

    // Streaming reply rejected.
    selectNode(container.querySelector('[data-item="say-live"] p')!.firstChild!);
    fireEvent.keyDown(window, { key: "l", code: "KeyL", ctrlKey: true });
    expect(onStageReply).not.toHaveBeenCalled();

    // User bubble rejected (never mislabeled as assistant reply).
    selectNode(container.querySelector('[data-item="user-1"] p')!.firstChild!);
    fireEvent.keyDown(window, { key: "l", code: "KeyL", ctrlKey: true });
    expect(onStageReply).not.toHaveBeenCalled();

    // Settled reply staged when active.
    selectNode(container.querySelector('[data-item="say-settled"] .txt p')!.firstChild!);
    fireEvent.keyDown(window, { key: "l", code: "KeyL", ctrlKey: true });
    expect(onStageReply).toHaveBeenCalledWith("Settled reply text", "say-settled");

    // Structured tool data-quote-source staged (never DOM-scraped) and FlowSelectionBar opens on mouseup.
    const toolText = container.querySelector('[data-item="tool-1"] pre')!.firstChild!;
    selectNode(toolText);
    fireEvent.mouseUp(container.querySelector(".flow")!);
    const quoteBtn = await screen.findByRole("button", { name: t("common.quote_selected_text") });
    expect(quoteBtn.getAttribute("data-key")).toBeTruthy();
    fireEvent.click(quoteBtn);
    expect(onStageSource).toHaveBeenCalledWith("modified: app.ts", "Shell · git status", "tool");

    // typingElsewhere blocks Ctrl+L.
    selectNode(container.querySelector('[data-item="say-settled"] .txt p')!.firstChild!);
    const search = screen.getByLabelText("search-box");
    search.focus();
    fireEvent.keyDown(search, { key: "l", code: "KeyL", ctrlKey: true });
    expect(onStageReply).toHaveBeenCalledTimes(1);

    // Covered pane (Settings open -> active=false) blocks Ctrl+L.
    rerender(<FlowHarness active={false} onStageReply={onStageReply} onStageSource={onStageSource} />);
    selectNode(container.querySelector('[data-item="say-settled"] .txt p')!.firstChild!);
    fireEvent.keyDown(window, { key: "l", code: "KeyL", ctrlKey: true });
    expect(onStageReply).toHaveBeenCalledTimes(1);
  });

  it("renders ShortcutsDialog from the shared localized KEYS catalog and closes on Escape", async () => {
    const onClose = vi.fn();
    render(<ShortcutsDialog onClose={onClose} />);
    const dialog = document.querySelector("dialog.shortcut-sheet")!;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelectorAll(".shortcut-row")).toHaveLength(KEYS.length);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
