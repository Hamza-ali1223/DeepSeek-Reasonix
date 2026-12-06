// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./testkit";
import { t } from "../i18n";
import { MockHub } from "../port/mock_hub";
import { MockPort } from "../port/mock";
import type { AgentPort, SessionStatus } from "../port/port";
import { ReceiptPrefContext } from "../state/foldpref";
import { loadReceiptPref, receiptPrefOf, showsReceipt } from "../state/prefs";
import type { Item } from "../state/session";
import { Settings } from "./Settings";
import { Transcript } from "./Transcript";
import { useFind } from "./usefind";

const adoptReceiptPref = (on: boolean) => receiptPrefOf().adopt(on ? "on" : "off");

afterEach(() => {
  cleanup();
  adoptReceiptPref(false);
  localStorage.clear();
  vi.restoreAllMocks();
});

const warnReceipt: Item = {
  t: "receipt",
  id: "r1",
  r: {
    verdict: "partial",
    saysSomething: true,
    severity: "warn",
    changes: [{ path: "a.go", reviewed: true }],
    gaps: [{ kind: "unverified_change", detail: "ruff check" }],
  },
};

const noticeReceipt: Item = {
  t: "receipt",
  id: "r2",
  r: {
    verdict: "incomplete",
    saysSomething: true,
    severity: "notice",
    unverified: ["UI not run"],
  },
};

const cleanReceipt: Item = {
  t: "receipt",
  id: "r3",
  r: {
    verdict: "done",
    saysSomething: true,
    changes: [{ path: "a.go", reviewed: true }],
    verifications: [{ command: "go test ./...", passed: true }],
  },
};

const items: Item[] = [
  { t: "say", id: "s1", text: "done", done: true },
  warnReceipt,
];

const noop = async () => undefined as never;
const transcript = (rows: Item[]) => (
  <Transcript
    items={rows}
    entering={[]}
    onEntered={() => {}}
    revision={1}
    waiting={{}}
    scroll={{ current: null }}
    hidden={false}
    focus={null}
    find={null}
    query=""
    onApprove={noop}
    onFullAccess={noop}
    onPlan={noop}
    onAnswer={noop}
    onForget={noop}
    onSettings={() => {}}
    onExtInvoke={() => {}}
    onExtSubmit={noop}
    onPrepareRewind={noop}
    onCommitRewind={noop}
    onPrepareFileRevert={noop}
    onCommitFileRevert={noop}
    checkpoints={new Map()}
    needsProject={false}
    onOpenProject={() => {}}
    onKeepHere={() => {}}
    onSuggest={() => {}}
  />
);

const card = () => document.querySelector('[data-item="r1"] .call');
const hint = (id = "r1") => document.querySelector<HTMLButtonElement>(`[data-item="${id}"] [data-action="chrome.receipt-line"]`);

describe("the receipt card", () => {
  it("draws a single line for warn and notice when hidden, and nothing for a clean receipt", () => {
    render(transcript([warnReceipt, noticeReceipt, cleanReceipt]));
    expect(card()).toBeNull();
    expect(hint("r1")?.textContent).toContain(t("chat.receipt_hint_gaps"));
    expect(hint("r2")?.textContent).toContain(t("chat.receipt_hint_declared"));
    expect(document.querySelector('[data-item="r3"]')?.textContent ?? "").toBe("");
  });

  it("expands and collapses the card from its one-line hint while the setting stays off", async () => {
    render(transcript(items));
    expect(card()).toBeNull();
    await userEvent.click(hint()!);
    expect(card()).not.toBeNull();
    expect(hint()?.getAttribute("aria-expanded")).toBe("true");
    await userEvent.click(hint()!);
    expect(card()).toBeNull();
    expect(hint()?.getAttribute("aria-expanded")).toBe("false");
  });

  it("switches between hint and full card as the preference flips", () => {
    render(transcript(items));
    expect(card()).toBeNull();
    expect(hint()).not.toBeNull();
    act(() => adoptReceiptPref(true));
    expect(card()).not.toBeNull();
    expect(hint()).toBeNull();
    act(() => adoptReceiptPref(false));
    expect(card()).toBeNull();
    expect(hint()).not.toBeNull();
  });

  it("is there on a transcript drawn after the preference is read as on", () => {
    adoptReceiptPref(true);
    render(transcript(items));
    expect(card()).not.toBeNull();
  });
});

describe("find", () => {
  it("follows the preference instead of a cached result", () => {
    const { result } = renderHook(() => useFind(items, 1, true, () => {}));
    act(() => result.current.ask("ruff"));
    expect(result.current.total).toBe(0);
    act(() => adoptReceiptPref(true));
    expect(result.current.total).toBeGreaterThan(0);
    act(() => adoptReceiptPref(false));
    expect(result.current.total).toBe(0);
  });
});

describe("the setting", () => {
  it("is one switch in the session settings, off by default, and flips the card at once", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const port = new MockPort() as unknown as AgentPort;
    render(
      <>
        <Settings
          hub={new MockHub() as never} port={port}
          status={{ toolApprovalMode: "ask" } as SessionStatus}
          theme="light" onTheme={() => {}} contrast="" onContrast={() => {}} weight="" onWeight={() => {}}
          look={{} as never} onLook={() => {}} reloadThemes={() => {}}
          onClose={() => {}} onChanged={() => {}} onError={() => {}} at="session"
          account={null} accountUnread="" reloadAccount={() => {}}
        />
        <ReceiptPrefContext.Provider value={receiptPrefOf(port)}>{transcript(items)}</ReceiptPrefContext.Provider>
      </>,
    );
    const sw = await screen.findByRole("switch", { name: t("settings.show_delivery_receipt_card") });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(card()).toBeNull();
    await userEvent.click(sw);
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(card()).not.toBeNull();
    expect((await port.receiptSettings()).show).toBe(true);
    await userEvent.click(sw);
    expect(card()).toBeNull();
    expect((await port.receiptSettings()).show).toBe(false);
  });

  it("puts the switch back and says why when the kernel refuses the save", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const mock = new MockPort();
    vi.spyOn(mock, "saveReceiptSettings").mockRejectedValue(new Error("disk full"));
    const port = mock as unknown as AgentPort;
    render(
      <Settings
        hub={new MockHub() as never} port={port}
        status={{ toolApprovalMode: "ask" } as SessionStatus}
        theme="light" onTheme={() => {}} contrast="" onContrast={() => {}} weight="" onWeight={() => {}}
        look={{} as never} onLook={() => {}} reloadThemes={() => {}}
        onClose={() => {}} onChanged={() => {}} onError={() => {}} at="session"
        account={null} accountUnread="" reloadAccount={() => {}}
      />,
    );
    const sw = await screen.findByRole("switch", { name: t("settings.show_delivery_receipt_card") });
    await userEvent.click(sw);
    expect(await screen.findByText(/disk full/)).toBeTruthy();
    expect(sw.getAttribute("aria-checked")).toBe("false");
  });
});

describe("the setting lives in the kernel", () => {
  it("is read from the kernel's answer", async () => {
    const port = new MockPort();
    await port.saveReceiptSettings(true);
    await loadReceiptPref(port, true);
    expect(showsReceipt(port)).toBe(true);
  });

  it("carries an old on from this browser to the kernel once, then drops the old key", async () => {
    localStorage.setItem("rx-turn-receipt", "on");
    const port = new MockPort();
    await loadReceiptPref(port, true);
    expect((await port.receiptSettings()).show).toBe(true);
    expect(showsReceipt(port)).toBe(true);
    expect(localStorage.getItem("rx-turn-receipt")).toBeNull();
  });

  it("drops an old off without writing anything: off is the kernel's default", async () => {
    localStorage.setItem("rx-turn-receipt", "off");
    const port = new MockPort();
    const save = vi.spyOn(port, "saveReceiptSettings");
    await loadReceiptPref(port, true);
    expect(save).not.toHaveBeenCalled();
    expect(showsReceipt(port)).toBe(false);
    expect(localStorage.getItem("rx-turn-receipt")).toBeNull();
  });

  it("does not undo a kernel choice that is already on with an old off", async () => {
    localStorage.setItem("rx-turn-receipt", "off");
    const port = new MockPort();
    await port.saveReceiptSettings(true);
    await loadReceiptPref(port, true);
    expect(showsReceipt(port)).toBe(true);
  });

  it("takes the old local choice only for this machine's own kernel", async () => {
    localStorage.setItem("rx-turn-receipt", "on");
    const remote = new MockPort();
    await loadReceiptPref(remote, false);
    expect((await remote.receiptSettings()).show).toBe(false);
    expect(localStorage.getItem("rx-turn-receipt")).toBe("on");
    const local = new MockPort();
    await loadReceiptPref(local, true);
    expect((await local.receiptSettings()).show).toBe(true);
    expect(localStorage.getItem("rx-turn-receipt")).toBeNull();
  });

  it("keeps one answer per kernel instead of the last reader's", async () => {
    const a = new MockPort();
    const b = new MockPort();
    await a.saveReceiptSettings(true);
    await loadReceiptPref(a, false);
    await loadReceiptPref(b, false);
    expect(showsReceipt(a)).toBe(true);
    expect(showsReceipt(b)).toBe(false);
  });

  it("draws nothing for a receipt until its kernel has answered", async () => {
    const port = new MockPort();
    const pref = receiptPrefOf(port);
    expect(pref.state()).toBe("unknown");
    render(<ReceiptPrefContext.Provider value={pref}>{transcript(items)}</ReceiptPrefContext.Provider>);
    expect(document.querySelector('[data-item="r1"]')?.textContent ?? "").toBe("");
    await port.saveReceiptSettings(true);
    await act(async () => { await loadReceiptPref(port, false); });
    expect(card()).not.toBeNull();
  });

  it("stays hidden when the kernel cannot be read", async () => {
    const port = new MockPort();
    vi.spyOn(port, "receiptSettings").mockRejectedValue(new Error("down"));
    await loadReceiptPref(port, true);
    expect(showsReceipt(port)).toBe(false);
  });
});
