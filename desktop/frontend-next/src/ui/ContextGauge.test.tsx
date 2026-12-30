// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { CONTEXT_BARS } from "../state/context_bar";
import { ContextGauge, contextReading } from "./ContextGauge";

afterEach(cleanup);

const ctx = (patch = {}) => ({ used: 50, window: 200, compact_at: 100, system: 10, tools: 10, user: 5, reply: 5, output: 20, ...patch }) as never;

describe("what the bar is measured against", () => {
  it("is full when compaction is due, not when the model is", () => {
    expect(contextReading(ctx()).fill).toBe(0.5);
    expect(contextReading(ctx({ used: 100 })).fill).toBe(1);
  });

  it("falls back to capacity where compaction is off or out of reach", () => {
    expect(contextReading(ctx({ compact_at: 0 })).fill).toBe(0.25);
    expect(contextReading(ctx({ compact_at: 201 })).fill).toBe(0.25);
    expect(contextReading(ctx({ compact_at: undefined })).fill).toBe(0.25);
  });

  it("stays inside the bar past the end, and draws nothing from a missing figure", () => {
    expect(contextReading(ctx({ used: 900 })).fill).toBe(1);
    expect(contextReading(ctx({ used: 0 })).fill).toBe(0);
    expect(contextReading(ctx({ window: 0, compact_at: 0 })).fill).toBe(0);
  });

  it("scales the parts to the usage they belong to, and calls it conversation when nobody split it", () => {
    const parts = contextReading(ctx()).parts;
    expect(parts.map((n) => +n.toFixed(3))).toEqual([0.1, 0.1, 0.05, 0.05, 0.2]);
    const bare = contextReading(ctx({ system: undefined, tools: undefined, user: undefined, reply: undefined, output: undefined }));
    expect(bare.parts).toEqual([0, 0, 0, 0, 0.5]);
  });
});

describe("each design", () => {
  it.each(CONTEXT_BARS)("%s draws every fill with finite, non-negative figures", (look) => {
    for (const used of [0, 1, 50, 99, 100, 500]) {
      const { container } = render(<ContextGauge look={look} reading={contextReading(ctx({ used }))} folds={9} />);
      const gauge = container.firstElementChild!;
      expect(gauge.getAttribute("aria-hidden")).toBe("true");
      expect(gauge.outerHTML).not.toMatch(/NaN|Infinity|undefined/);
      for (const el of gauge.querySelectorAll("rect")) {
        expect(Number(el.getAttribute("width"))).toBeGreaterThanOrEqual(0);
        expect(Number(el.getAttribute("height"))).toBeGreaterThanOrEqual(0);
      }
      cleanup();
    }
  });

  it.each(CONTEXT_BARS.filter((look) => look !== "circle"))("%s shows more as the context fills", (look) => {
    const inked = (used: number) => {
      const { container } = render(<ContextGauge look={look} reading={contextReading(ctx({ used }))} folds={0} />);
      const sum = [...container.querySelectorAll('[data-ink="base"], [data-ink="talk"], [data-part]')]
        .reduce((n, el) => n + (el.tagName === "circle" ? 1 : Number(el.getAttribute("width"))), 0);
      cleanup();
      return sum;
    };
    expect(inked(30)).toBeLessThan(inked(60));
    expect(inked(60)).toBeLessThan(inked(100));
  });

  it.each(["folds", "folded-ruler", "sheets", "tape", "stitches", "smoked-glass"] as const)("%s keeps one mark for each compaction, five at most", (look) => {
    const marks = (folds: number) => {
      const { container } = render(<ContextGauge look={look} reading={contextReading(ctx())} folds={folds} />);
      const n = container.querySelectorAll("[data-fold]").length;
      cleanup();
      return n;
    };
    expect([0, 1, 3, 5, 12].map(marks)).toEqual([0, 1, 3, 5, 5]);
  });

  it("gives two clipped gauges on one screen their own clip", () => {
    for (const look of ["corner", "smoked-glass"] as const) {
      const { container } = render(<><ContextGauge look={look} reading={contextReading(ctx())} folds={0} /><ContextGauge look={look} reading={contextReading(ctx())} folds={0} /></>);
      const ids = [...container.querySelectorAll("clipPath")].map((el) => el.id);
      expect(new Set(ids).size).toBe(2);
      cleanup();
    }
  });
});
