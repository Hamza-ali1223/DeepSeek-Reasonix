import { describe, expect, it } from "vitest";
import { fitMeterRail } from "./MeterRail";

function mockRail(available: number, widthsByTier: Record<string, number[]>): HTMLElement {
  const dataset: Record<string, string> = {};
  const maxChildren = Math.max(...Object.values(widthsByTier).map((w) => w.length));
  const children = Array.from({ length: maxChildren }, (_, i) => ({
    getBoundingClientRect: () => {
      const list = widthsByTier[dataset.fit ?? "0"] ?? [];
      return { width: list[i] ?? 0 };
    },
  }));
  return {
    clientWidth: available,
    dataset,
    children,
  } as unknown as HTMLElement;
}

describe("fitMeterRail", () => {
  const widths: Record<string, number[]> = {
    "0": [100, 90, 90, 120, 110, 24, 160, 90, 180], // 964 + 8 = 972
    "1": [100, 90, 90, 120, 110, 24, 48, 28, 48],    // 658 + 8 = 666
    "2": [100, 90, 90, 60, 50, 24, 48, 28, 48],      // 538 + 8 = 546
    "3": [100, 55, 55, 60, 50, 24, 48, 28, 48],      // 468 + 8 = 476
    "4": [100, 55, 55, 0, 0, 0, 48, 28, 48],         // 334 + 5 = 339
    "5": [100, 0, 55, 0, 0, 0, 48, 28, 48],          // 279 + 4 = 283
  };

  it("picks the least-compact tier that fits at every width without middle-state clipping", () => {
    const cases: Array<[number, number]> = [
      [1000, 0],
      [900, 1],
      [750, 1],
      [620, 2],
      [500, 3],
      [400, 4],
      [300, 5],
      [200, 5],
    ];
    for (const [available, expected] of cases) {
      const el = mockRail(available, widths);
      const tier = fitMeterRail(el);
      expect(tier, `width=${available}`).toBe(expected);
      expect(el.dataset.fit, `width=${available}`).toBe(String(expected));
    }
  });

  it("relaxes back to tier 0 when the pane widens again", () => {
    const el = mockRail(500, widths);
    expect(fitMeterRail(el)).toBe(3);
    Object.defineProperty(el, "clientWidth", { value: 1000, configurable: true });
    expect(fitMeterRail(el)).toBe(0);
    expect(el.dataset.fit).toBe("0");
  });

  it("leaves data-fit unset when clientWidth is 0", () => {
    const el = mockRail(0, widths);
    expect(fitMeterRail(el)).toBe(0);
    expect(el.dataset.fit).toBeUndefined();
  });
});
