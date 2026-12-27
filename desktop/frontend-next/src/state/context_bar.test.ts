// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { CONTEXT_BARS, contextBar, onContextBarChange, setContextBar } from "./context_bar";

afterEach(() => {
  vi.restoreAllMocks();
  setContextBar("folds");
  localStorage.clear();
});

it("draws paper folds until this machine chose, and for a name it does not know", () => {
  expect(contextBar()).toBe("folds");
  for (const bad of ["", "ring", "FOLDS", "__proto__"]) {
    localStorage.setItem("rx-context-bar", bad);
    expect(contextBar()).toBe("folds");
  }
});

it("remembers every design it offers and tells the reading at once", () => {
  const heard = vi.fn();
  const off = onContextBarChange(heard);
  for (const id of CONTEXT_BARS) {
    setContextBar(id);
    expect(contextBar()).toBe(id);
    expect(localStorage.getItem("rx-context-bar")).toBe(id);
  }
  expect(heard).toHaveBeenCalledTimes(CONTEXT_BARS.length);
  off();
  setContextBar("circle");
  expect(heard).toHaveBeenCalledTimes(CONTEXT_BARS.length);
});

it("follows a choice made in another window, and nothing else stored there", () => {
  const heard = vi.fn();
  const off = onContextBarChange(heard);
  window.dispatchEvent(new StorageEvent("storage", { key: "rx-effects" }));
  expect(heard).not.toHaveBeenCalled();
  window.dispatchEvent(new StorageEvent("storage", { key: "rx-context-bar" }));
  expect(heard).toHaveBeenCalledTimes(1);
  off();
});

it("keeps the choice for this window when storage refuses it", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
  setContextBar("beads");
  expect(contextBar()).toBe("beads");
});
