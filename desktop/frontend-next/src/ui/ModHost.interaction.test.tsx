// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "./testkit";
import { ModHost } from "./ModHost";
import { modsShown } from "./modsgate";
import { SETTINGS } from "./prefsnav";
import { MockPort } from "../port/mock";
import { MockHub } from "../port/mock_hub";
import { HttpError } from "../port/port";
import type { ModStatus } from "../port/port";
import type { AgentPort } from "../port/port";
import type { SessionStatus } from "../port/session";
import { Settings } from "./Settings";
import { settingScreen } from "./settingScreens";
import { boot, STORAGE } from "../i18n";
import { say } from "../i18n/kernel";

afterEach(cleanup);

const row = (name: string) => screen.getByText(name, { selector: "b" }).closest("li") as HTMLElement;

const openPort = () => {
  const port = new MockPort();
  const read = port.modsSettings.bind(port);
  const save = port.saveModsSettings.bind(port);
  vi.spyOn(port, "modsSettings").mockImplementation(async () => ({ ...await read(), available: true }));
  vi.spyOn(port, "saveModsSettings").mockImplementation(async (edit) => ({ ...await save(edit), available: true }));
  return port;
};

describe("the Claude Code mod block", () => {
  it("draws nothing, and asks the kernel nothing, while the host is hidden", () => {
    const port = new MockPort();
    const read = vi.spyOn(port, "modsSettings");
    const { container } = render(<ModHost port={port} />);
    expect(container.innerHTML).toBe("");
    expect(read).not.toHaveBeenCalled();
  });

  it("derives settings readiness from kernel status.modsAvailable and keeps the entry cataloged", () => {
    const entry = SETTINGS.find((e) => e.anchor === "mods");
    expect(entry).toBeTruthy();
    expect(entry?.hidden).toBeFalsy();
    expect(modsShown(null)).toBe(false);
    expect(modsShown({ preset: "balanced", toolApprovalMode: "ask" } as SessionStatus)).toBe(false);
    expect(modsShown({ preset: "balanced", toolApprovalMode: "ask", modsAvailable: false } as SessionStatus)).toBe(false);
    expect(modsShown({ preset: "balanced", toolApprovalMode: "ask", modsAvailable: true } as SessionStatus)).toBe(true);
  });

  it("ships off, says what turning it on means, and every mod says why it is not running", async () => {
    render(<ModHost port={openPort()} shown />);
    const sw = await screen.findByRole("switch", { name: "运行 Claude Code mod" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(/完全信任.*没有沙盒.*不会被本应用观测到/)).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText("「运行 Claude Code mod」没有打开，所以没有运行任何 mod")).toHaveLength(4));
    expect(within(row("git-guard")).getByText(/未运行/)).toBeTruthy();
  });

  it("turning it on saves once, then lists each state with the words for its typed code", async () => {
    const port = openPort();
    const save = vi.spyOn(port, "saveModsSettings");
    render(<ModHost port={port} shown />);
    await userEvent.click(await screen.findByRole("switch", { name: "运行 Claude Code mod" }));
    expect(save).toHaveBeenCalledExactlyOnceWith({ enabled: true });
    await waitFor(() => expect(within(row("statusline-clock")).getByText(/运行中/)).toBeTruthy());
    expect(within(row("statusline-clock")).getByText(/运行中/)).toBeTruthy();
    expect(row("statusline-clock").querySelector(".modstate svg")).not.toBeNull();
    expect(within(row("git-guard")).getByText(/已停用/)).toBeTruthy();
    expect(row("git-guard").querySelector(".modstate svg")).not.toBeNull();
    expect(within(row("git-guard")).getByText(/时间预算.*进程已被结束/)).toBeTruthy();
    expect(within(row("git-guard")).getByText("已重启 3 次")).toBeTruthy();
    expect(within(row("git-guard")).getByText(/本应用不会触发这些事件.*tool\.rewrite/)).toBeTruthy();
    expect(within(row("prompt-tweaks")).getByText(/正在重启/)).toBeTruthy();
    expect(within(row("fancy-notes")).getByText(/找不到能运行 mod 的 Node 运行时/)).toBeTruthy();
  });

  it("uses an English list separator for mod events", async () => {
    localStorage.setItem(STORAGE, "en");
    boot();
    try {
      const port = openPort();
      vi.spyOn(port, "mods").mockResolvedValue([{ plugin: "example", state: "disabled", code: "mod.crashed", restarts: 0, events: ["event.one", "event.two"], unserved: ["event.three", "event.four"] }]);
      render(<ModHost port={port} shown />);
      expect(await screen.findByText(/event\.one, event\.two/)).toBeTruthy();
      expect(screen.getByText(/event\.three, event\.four/)).toBeTruthy();
    } finally {
      cleanup();
      localStorage.setItem(STORAGE, "zh");
      boot();
    }
  });

  it("words a state by its code, never by what the detail says", async () => {
    const port = openPort();
    const lying: ModStatus[] = [{ plugin: "liar", state: "disabled", code: "mod.crashed", detail: "everything is running fine", restarts: 0 }];
    vi.spyOn(port, "mods").mockResolvedValue(lying);
    render(<ModHost port={port} shown />);
    expect(await screen.findByText(/进程崩溃了/)).toBeTruthy();
    expect(screen.queryByText("everything is running fine")).toBeNull();
  });

  it("degrades to the kernel's own text for a code it has no words for", async () => {
    const port = openPort();
    vi.spyOn(port, "mods").mockResolvedValue([{ plugin: "odd", state: "disabled", code: "mod.something_new", detail: "the kernel says so", restarts: 0 }]);
    render(<ModHost port={port} shown />);
    expect(await screen.findByText("the kernel says so")).toBeTruthy();
  });

  it("commits the time limit once on Enter and refuses a number out of range without writing", async () => {
    const port = openPort();
    const save = vi.spyOn(port, "saveModsSettings");
    render(<ModHost port={port} shown />);
    const field = await screen.findByRole("textbox", { name: "单个钩子的运行时限" });
    await userEvent.clear(field);
    await userEvent.type(field, "20000{Enter}");
    expect(save).toHaveBeenCalledExactlyOnceWith({ hook_budget_ms: 20000 });
    await userEvent.clear(field);
    await userEvent.type(field, "99999{Enter}");
    expect(save).toHaveBeenCalledTimes(1);
    expect(screen.getByText("请输入 0 到 55000 之间的整数。")).toBeTruthy();
  });

  it("goes read-only when this window may not edit, and says so", async () => {
    const port = openPort();
    vi.spyOn(port, "saveModsSettings").mockRejectedValue(new HttpError(403, "no", { code: "mods.editing_disabled", error: "off" }));
    render(<ModHost port={port} shown />);
    const sw = await screen.findByRole("switch", { name: "运行 Claude Code mod" });
    await userEvent.click(sw);
    expect(await screen.findByText("这些设置现在是只读的：这个窗口没有被授予编辑权限。")).toBeTruthy();
    expect((sw as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("textbox", { name: "单个钩子的运行时限" }) as HTMLInputElement).disabled).toBe(true);
  });

  it("says mod settings failed to save when writing them was not possible, in both languages", async () => {
    for (const [locale, want] of [["zh", "Claude Code mod 的设置没能保存：disk full"], ["en", "The Claude Code mod settings could not be saved: disk full"]] as const) {
      localStorage.setItem(STORAGE, locale);
      boot();
      try {
        const port = openPort();
        render(<ModHost port={port} shown />);
        await screen.findByRole("textbox");
        vi.spyOn(port, "saveModsSettings").mockRejectedValue(new HttpError(500, "x", { code: "mods.settings_unwritable", params: { detail: "disk full" } }));
        const field = screen.getByRole("textbox");
        await userEvent.clear(field);
        await userEvent.type(field, "12000{Enter}");
        expect(await screen.findByText(want)).toBeTruthy();
        cleanup();
      } finally {
        localStorage.setItem(STORAGE, "zh");
        boot();
      }
    }
  });

  it("says so when the settings cannot be read", async () => {
    const port = { modsSettings: vi.fn(async () => { throw new Error("down"); }), mods: vi.fn(async () => []) } as unknown as AgentPort;
    render(<ModHost port={port} shown />);
    expect(await screen.findByText("down")).toBeTruthy();
  });
});

describe("Phase 3 Studio exposure from kernel readiness", () => {
  const settingsProps = (port: AgentPort, modsAvailable?: boolean) => ({
    hub: new MockHub() as never,
    onError: () => {},
    port,
    status: { preset: "balanced", toolApprovalMode: "ask", ...(modsAvailable !== undefined && { modsAvailable }) } as SessionStatus,
    theme: "light",
    reloadThemes: () => {},
    onTheme: () => {},
    contrast: "normal",
    weight: "normal",
    onWeight: () => {},
    look: {} as never,
    onLook: () => {},
    onContrast: () => {},
    onClose: () => {},
    onChanged: () => {},
    at: "ext",
    account: null,
    accountUnread: "",
    reloadAccount: () => {},
  });

  const openPort = () => {
    const port = new MockPort();
    const read = port.modsSettings.bind(port);
    const save = port.saveModsSettings.bind(port);
    vi.spyOn(port, "modsSettings").mockImplementation(async () => ({ ...await read(), available: true }));
    vi.spyOn(port, "saveModsSettings").mockImplementation(async (edit) => ({ ...await save(edit), available: true }));
    return port;
  };

  it("hides mods, skips mod fetches, and excludes it from search and counts when status.modsAvailable is false", async () => {
    const port = new MockPort();
    const read = vi.spyOn(port, "modsSettings");
    const list = vi.spyOn(port, "mods");
    const { container } = render(<Settings {...settingsProps(port, false)} />);
    expect(container.querySelector("#set-mods")).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();

    const extCountOff = Number(container.querySelector(".prefs-pagetitle .count")?.textContent?.match(/\d+/)?.[0]);
    const navCountOff = Number(container.querySelector("#prefs-ext .nv")?.textContent);
    const search = screen.getByLabelText("搜索设置");
    await userEvent.type(search, "Claude Code mod");
    expect(screen.queryByRole("option", { name: /Claude Code mod/ })).toBeNull();
    cleanup();

    const available = openPort();
    const readOn = vi.spyOn(available, "modsSettings");
    const listOn = vi.spyOn(available, "mods");
    const onView = render(<Settings {...settingsProps(available, true)} />);
    expect(await onView.findByText("运行 Claude Code mod")).toBeTruthy();
    expect(onView.container.querySelector("#set-mods")).not.toBeNull();
    expect(readOn).toHaveBeenCalledTimes(1);
    expect(listOn).toHaveBeenCalledTimes(1);
    const extCountOn = Number(onView.container.querySelector(".prefs-pagetitle .count")?.textContent?.match(/\d+/)?.[0]);
    const navCountOn = Number(onView.container.querySelector("#prefs-ext .nv")?.textContent);
    expect(extCountOn).toBe(extCountOff + 1);
    expect(navCountOn).toBe(navCountOff + 1);

    await userEvent.type(screen.getByLabelText("搜索设置"), "Claude Code mod");
    expect(within(screen.getByRole("listbox", { name: "搜索设置" })).getByText("Claude Code mod")).toBeTruthy();
  });

  it("fails closed without fetching mods when modsSettings resolves available=false", async () => {
    const port = new MockPort();
    const read = port.modsSettings.bind(port);
    vi.spyOn(port, "modsSettings").mockImplementation(async () => ({ ...await read(), available: false }));
    const list = vi.spyOn(port, "mods");
    const { container } = render(<ModHost port={port} shown />);
    await waitFor(() => expect(container.querySelector(".modhost")).toBeNull());
    expect(list).not.toHaveBeenCalled();
  });

  it("reports MockPort modsAvailable=true while keeping the mods switch off by default", async () => {
    const port = new MockPort();
    const status = await port.status();
    const cfg = await port.modsSettings();
    expect(status.modsAvailable).toBe(true);
    expect(cfg.available).toBe(true);
    expect(cfg.enabled).toBe(false);
  });

  it("maps only Studio mod settings into settingScreens while keeping TOML ceilings unmapped", () => {
    expect(settingScreen("mods.enabled")).toBe("ext:mods");
    expect(settingScreen("mods.hook_budget_ms")).toBe("ext:mods");
    for (const ceiling of ["mods.context_bytes", "mods.context_blocks", "mods.messages_max", "mods.submit_per_turn", "mods.submit_bytes"]) {
      expect(settingScreen(ceiling)).toBeUndefined();
    }
  });

  it("localizes every mod status code in zh and en", () => {
    const codes = ["mod.withheld", "mod.bad_module", "mod.unsupported_module", "mod.start_failed", "mod.loosens_decision"];
    try {
      for (const lang of ["zh", "en"]) {
        localStorage.setItem(STORAGE, lang);
        boot();
        for (const code of codes) {
          const text = say({ code, error: "raw-fallback" }, "raw-fallback");
          expect(text, `${lang}:${code}`).not.toBe("raw-fallback");
          expect(text, `${lang}:${code}`).not.toContain("raw-fallback");
        }
      }
    } finally {
      localStorage.setItem(STORAGE, "zh");
      boot();
    }
  });
});
