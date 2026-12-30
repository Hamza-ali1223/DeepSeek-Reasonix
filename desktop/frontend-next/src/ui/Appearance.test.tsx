// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { t } from "../i18n";
import { MockPort } from "../port/mock";
import type { Appearance as Look } from "../port/port";
import { onReadingRhythmChange, readingRhythm, setReadingRhythm } from "../state/prefs";
import { CONTEXT_BARS, contextBar, setContextBar } from "../state/context_bar";
import { Appearance } from "./Appearance";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  setReadingRhythm("comfortable");
  setContextBar("folds");
  delete document.documentElement.dataset.rhythm;
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const selected: Look = {
  wallpaper: { kind: "image", url: "/selected.jpg", opacity: 0.5, dim: 0.55, focusX: 0.25, focusY: 0.75 },
};

function draw(initial: Look = selected) {
  const port = new MockPort();
  const upload = vi.spyOn(port, "uploadWallpaper").mockResolvedValue(selected);
  const clear = vi.spyOn(port, "clearWallpaper").mockResolvedValue();
  const save = vi.fn();
  function Settings() {
    const [look, setLook] = useState(initial);
    return <Appearance port={port} theme="light" contrast="" weight="" onTheme={() => {}} onContrast={() => {}}
      onWeight={() => {}} reloadThemes={() => {}} look={look} onLook={(next) => { save(next); setLook(next); }} />;
  }
  return { ...render(<Settings />), upload, clear, save };
}

it("exposes the wallpaper section and its single selected preview without opening a disclosure", async () => {
  const { container } = draw();
  const section = container.querySelector('#set-wallpaper[data-setting="wallpaper"]')!;
  expect(section.closest("details")).toBeNull();
  const preview = screen.getByRole("img", { name: t("look.wallpaper") });
  expect(section.contains(preview)).toBe(true);
  expect(container.querySelectorAll(".paperview")).toHaveLength(1);
  expect(preview.style.backgroundImage).toContain("/selected.jpg");
  expect(preview.style.backgroundPosition).toBe("25% 75%");
  expect((preview.querySelector("i") as HTMLElement).style.opacity).toBe("0.5");
  expect((preview.querySelector("b") as HTMLElement).style.opacity).toBe("0.55");
  await waitFor(() => expect(container.querySelector(".palettes")).not.toBeNull());
});

it("keeps upload, replacement, adjustment and removal on the same appearance state", async () => {
  const { container, upload, clear, save } = draw({});
  const input = container.querySelector('input[data-action="wallpaper.change"]') as HTMLInputElement;
  const first = new File(["image"], "wallpaper.png", { type: "image/png" });
  expect(container.querySelector(".paperview")).toBeNull();
  fireEvent.change(input, { target: { files: [first] } });
  await waitFor(() => expect(upload).toHaveBeenCalledWith(first));
  await screen.findByRole("img", { name: t("look.wallpaper") });
  expect(input.value).toBe("");
  const second = new File(["replacement"], "replacement.jpg", { type: "image/jpeg" });
  fireEvent.change(input, { target: { files: [second] } });
  await waitFor(() => expect(upload).toHaveBeenCalledWith(second));
  for (const [name, field, value] of [["浓度", "opacity", "0.8"], ["压暗", "dim", "0.2"], ["横向焦点", "focusX", "0.6"], ["纵向焦点", "focusY", "0.4"]]) {
    fireEvent.change(screen.getByRole("slider", { name: new RegExp(t(name)) }), { target: { value } });
    expect(save.mock.lastCall?.[0].wallpaper[field]).toBe(Number(value));
  }
  expect(screen.getByRole("img", { name: t("look.wallpaper") }).style.backgroundPosition).toBe("60% 40%");
  fireEvent.click(container.querySelector('[data-action="wallpaper.remove"]')!);
  await waitFor(() => expect(clear).toHaveBeenCalledOnce());
  await waitFor(() => expect(container.querySelector(".paperview")).toBeNull());
  expect(save.mock.lastCall?.[0].wallpaper).toBeUndefined();
  expect(screen.getByRole("button", { name: t("look.choose_an_image_or_video") })).toBeTruthy();
});

it("updates reading rhythm preference and reflects data-rhythm on the document root", () => {
  function Harness() {
    const rhythm = useSyncExternalStore(onReadingRhythmChange, readingRhythm);
    useEffect(() => {
      if (rhythm === "compact" || rhythm === "relaxed") document.documentElement.dataset.rhythm = rhythm;
      else delete document.documentElement.dataset.rhythm;
    }, [rhythm]);
    const port = new MockPort();
    return (
      <Appearance
        port={port}
        theme="light"
        contrast=""
        weight=""
        onTheme={() => {}}
        onContrast={() => {}}
        onWeight={() => {}}
        reloadThemes={() => {}}
        look={{}}
        onLook={() => {}}
      />
    );
  }
  render(<Harness />);
  const compact = screen.getByRole("radio", { name: t("look.rhythm_compact") });
  const comfortable = screen.getByRole("radio", { name: t("look.rhythm_comfortable") });
  const relaxed = screen.getByRole("radio", { name: t("look.rhythm_relaxed") });
  expect(comfortable.getAttribute("aria-checked")).toBe("true");
  expect(document.documentElement.dataset.rhythm).toBeUndefined();

  fireEvent.click(compact);
  expect(readingRhythm()).toBe("compact");
  expect(compact.getAttribute("aria-checked")).toBe("true");
  expect(document.documentElement.dataset.rhythm).toBe("compact");

  fireEvent.click(relaxed);
  expect(readingRhythm()).toBe("relaxed");
  expect(document.documentElement.dataset.rhythm).toBe("relaxed");

  fireEvent.click(comfortable);
  expect(readingRhythm()).toBe("comfortable");
  expect(document.documentElement.dataset.rhythm).toBeUndefined();
});

it("offers every context bar by name and drawing, and says which one is in use", async () => {
  Element.prototype.scrollIntoView ??= () => {};
  const { container } = draw();
  const row = container.querySelector<HTMLElement>('#set-context-bar[data-setting="context-bar"]')!;
  const trigger = row.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
  expect(trigger.textContent).toContain(t("look.context_bar_folds"));
  expect(trigger.title).toBe(t("look.context_bar_folds_desc"));
  expect(trigger.querySelector(".ctxgauge")?.getAttribute("data-look")).toBe("folds");
  fireEvent.click(trigger);
  const menu = document.querySelector<HTMLElement>(".ctxpick-menu:not([hidden])")!;
  expect(menu.querySelector(".mfind")).toBeNull();
  const rows = [...menu.querySelectorAll<HTMLButtonElement>('[data-action="appearance.context-bar"]')];
  expect(rows.map((el) => el.dataset.value)).toEqual([...CONTEXT_BARS]);
  expect(new Set(rows.map((el) => el.querySelector(".lb")?.textContent)).size).toBe(CONTEXT_BARS.length);
  for (const el of rows) {
    expect(el.querySelector(".ctxgauge, .studio-context-ring")).not.toBeNull();
    expect(el.title.length).toBeGreaterThan(0);
    expect(el.getAttribute("aria-description")).toBe(el.title);
  }
  const desc = menu.querySelector<HTMLElement>(".ctxpick-desc")!;
  expect(desc.textContent).toBe(t("look.context_bar_folds_desc"));
  const smoked = rows.find((el) => el.dataset.value === "smoked-glass")!;
  fireEvent.pointerEnter(smoked);
  expect(desc.textContent).toBe(t("look.context_bar_smoked_glass_desc"));
  expect(rows.filter((el) => el.getAttribute("aria-current")).map((el) => el.dataset.value)).toEqual(["folds"]);
  fireEvent.click(rows.find((el) => el.dataset.value === "lines")!);
  expect(contextBar()).toBe("lines");
  expect(trigger.textContent).toContain(t("look.context_bar_lines"));
  expect(trigger.title).toBe(t("look.context_bar_lines_desc"));
  expect(document.activeElement).toBe(trigger);
  await waitFor(() => expect(container.querySelector(".palettes")).not.toBeNull());
});
