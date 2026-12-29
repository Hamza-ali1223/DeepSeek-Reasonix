// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./testkit";
import { adopt, t } from "../i18n";
import { ToolDeliveryPicker } from "./ToolDeliveryPicker";
import type { ToolDeliveryEstimates } from "../port/port";

afterEach(() => {
  cleanup();
  adopt("zh");
  vi.restoreAllMocks();
});

const estimates: ToolDeliveryEstimates = {
  minimal: { totalTokens: 4400, toolTokens: 2100, toolCount: 14 },
  full: { totalTokens: 12600, toolTokens: 10300, toolCount: 38 },
};

describe("ToolDeliveryPicker", () => {
  it("shows Minimal pre-chat, opens popover with System + Tools estimates, and picks Full", () => {
    adopt("en");
    const onPick = vi.fn();
    render(<ToolDeliveryPicker mode="minimal" locked={false} estimates={estimates} onPick={onPick} />);

    const trigger = screen.getByRole("button");
    expect(trigger.textContent).toContain(t("composer.tool_delivery_minimal"));
    fireEvent.click(trigger);

    expect(screen.getByText(t("composer.tool_delivery"))).toBeTruthy();
    expect(screen.getByText(t("composer.tool_delivery_turn1_sys_tools"))).toBeTruthy();
    expect(screen.getByText("~4.4k tok · 14")).toBeTruthy();
    expect(screen.getByText("~12.6k tok · 38")).toBeTruthy();

    fireEvent.click(screen.getByRole("menuitem", { name: new RegExp(t("composer.tool_delivery_full_title")) }));
    expect(onPick).toHaveBeenCalledWith("full");
  });

  it("renders locked icon-only without mount animation on resumed sessions", () => {
    const { container } = render(
      <ToolDeliveryPicker mode="full" locked={true} ready={true} sessionKey="sess-1" estimates={estimates} onPick={vi.fn()} />,
    );
    const badge = container.querySelector(".delivery-picker[data-locked]");
    expect(badge).toBeTruthy();
    expect(badge?.hasAttribute("data-animating")).toBe(false);
    expect(badge?.getAttribute("tabindex")).toBe("0");
    expect(badge?.getAttribute("role")).toBeNull();
    const expectedTip = t("composer.tool_delivery_locked_tooltip", { mode: t("composer.tool_delivery_full") });
    expect(badge?.getAttribute("title")).toBe(expectedTip);
  });

  it("does not animate when initial status hydrates as locked or when switching to a locked session", () => {
    const onPick = vi.fn();
    const { container, rerender } = render(
      <ToolDeliveryPicker mode="minimal" locked={false} ready={false} sessionKey={undefined} estimates={estimates} onPick={onPick} />,
    );
    // Initial GET /status resolves for a resumed locked session.
    rerender(
      <ToolDeliveryPicker mode="full" locked={true} ready={true} sessionKey="sess-resumed" estimates={estimates} onPick={onPick} />,
    );
    expect(container.querySelector(".delivery-picker[data-locked]")?.hasAttribute("data-animating")).toBe(false);

    // Switch to a fresh unlocked session, then /resume a different locked session.
    rerender(
      <ToolDeliveryPicker mode="minimal" locked={false} ready={true} sessionKey="sess-fresh" estimates={estimates} onPick={onPick} />,
    );
    rerender(
      <ToolDeliveryPicker mode="full" locked={true} ready={true} sessionKey="sess-other" estimates={estimates} onPick={onPick} />,
    );
    expect(container.querySelector(".delivery-picker[data-locked]")?.hasAttribute("data-animating")).toBe(false);
  });

  it("animates collapse only when transitioning from unlocked to locked on Turn 1 of the same session", () => {
    const onPick = vi.fn();
    const { container, rerender } = render(
      <ToolDeliveryPicker mode="minimal" locked={false} ready={true} sessionKey="sess-1" estimates={estimates} onPick={onPick} />,
    );
    expect(container.querySelector(".delivery-picker[data-locked]")).toBeNull();

    rerender(<ToolDeliveryPicker mode="minimal" locked={true} ready={true} sessionKey="sess-1" estimates={estimates} onPick={onPick} />);
    const badge = container.querySelector(".delivery-picker[data-locked]");
    expect(badge).toBeTruthy();
    expect(badge?.hasAttribute("data-animating")).toBe(true);
  });
});
