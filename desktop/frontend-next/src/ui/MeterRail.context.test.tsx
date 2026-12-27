// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import "./testkit";
import { MeterRail } from "./MeterRail";
import { setContextBar } from "../state/context_bar";

afterEach(() => { cleanup(); setContextBar("folds"); localStorage.clear(); });

const rail = (used: number, patch = {}, folds?: number) => render(
  <MeterRail
    tps={0} trail={[]} running={false} speed={{ output: 0, modelSeconds: 0, average: 0, firstToken: 0 }}
    metrics={{ hit: 0, miss: 0 }} ctx={{ used, window: 100, items: [], ...patch } as never} folds={folds} mcp={[]} compact={{ phase: "idle" } as never} cost={[]} wallet={{} as never}
    hideAmounts={false} tasks={[]} jobs={[]} onSettings={vi.fn()} onCancelJob={vi.fn(async () => {})}
  />,
);
const level = (c: HTMLElement) => c.querySelector(".studio-meter-context")?.getAttribute("data-level");

describe("the context reading", () => {
  it("stays plain while there is room", () => {
    expect(level(rail(19).container)).toBeNull();
    cleanup();
    expect(level(rail(79).container)).toBeNull();
  });

  it("turns warm from 80% so the limit is seen coming, with no dialog", () => {
    const { container } = rail(86);
    expect(level(container)).toBe("high");
    expect(container.querySelector('[data-open] [role="dialog"]')).toBeNull();
  });

  it("counts to the point of compaction, and says the same share in the card", () => {
    const { container } = rail(40, { compact_at: 80 });
    expect(container.querySelector(".studio-meter-context b")?.textContent).toBe("50%");
    expect(container.querySelector(".chrome-context-card header strong")?.textContent).toBe("50%");
  });

  it("warns by the model's own limit, wherever compaction was placed", () => {
    expect(level(rail(40, { compact_at: 45 }).container)).toBeNull();
    cleanup();
    expect(level(rail(86, { compact_at: 90 }).container)).toBe("high");
  });

  it("draws the chosen design, and changes with the choice", () => {
    const { container } = rail(40, {}, 2);
    const look = () => container.querySelector(".studio-meter-context .ctxgauge")?.getAttribute("data-look");
    expect(look()).toBe("folds");
    expect(container.querySelectorAll(".studio-meter-context [data-fold]")).toHaveLength(2);
    act(() => setContextBar("beads"));
    expect(look()).toBe("beads");
    act(() => setContextBar("circle"));
    expect(look()).toBeUndefined();
    expect(container.querySelector(".studio-context-ring")).not.toBeNull();
  });
});
