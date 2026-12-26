// @vitest-environment jsdom
import "./testkit";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import studioCss from "../styles/studio.css?raw";
import workbenchCss from "../design/workbench.css?raw";
import { MockPort } from "../port/mock";
import { WorkbenchPanel } from "./WorkbenchPanel";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function mountWorkbench(changes = [{ path: "README.md", status: "modified" as const }]) {
  const onDismiss = vi.fn();
  const view = render(
    <WorkbenchPanel
      port={new MockPort()}
      tabs={[]}
      manual={false}
      shown
      scheme="dark"
      changes={changes}
      onDismiss={onDismiss}
      onCloseManual={vi.fn()}
      onSurfaces={vi.fn()}
      onExternal={vi.fn()}
    />,
  );
  return { onDismiss, ...view };
}

describe("fluid workbench states", () => {
  it("starts compact (data-empty) with the folder/changes toggle live, and expands when toggled", async () => {
    const { container } = mountWorkbench();
    const wb = container.querySelector(".workbench")!;
    expect(wb.hasAttribute("data-empty")).toBe(true);
    expect(container.querySelector(".workbench-launcher")).not.toBeNull();

    const filesToggle = container.querySelector<HTMLElement>('[data-action="workbench.files"]')!;
    expect(filesToggle).not.toBeNull();
    expect(filesToggle.querySelector(".workbench-files-count")?.textContent).toBe("1");

    await userEvent.click(filesToggle);
    await waitFor(() => expect(wb.hasAttribute("data-empty")).toBe(false));
    // The open explorer marks its changes itself.
    expect(filesToggle.querySelector(".workbench-files-count")).toBeNull();
    expect(container.querySelector(".workbench-body")?.hasAttribute("data-files")).toBe(true);
  });

  it("stays in the full flush-top state when opening + New tab beside an existing tab", async () => {
    const { container } = mountWorkbench([]);
    const wb = container.querySelector(".workbench")!;
    await userEvent.click(container.querySelector<HTMLElement>('[data-action="workbench.files"]')!);
    await userEvent.click(await screen.findByRole("button", { name: "README.md" }));
    expect(wb.hasAttribute("data-empty")).toBe(false);

    // Hide the explorer tree so only the open file tab remains, then open + New tab.
    await userEvent.click(container.querySelector<HTMLElement>('[data-action="workbench.files"]')!);
    await userEvent.click(container.querySelector<HTMLElement>('[data-action="workbench.new"]')!);

    expect(wb.hasAttribute("data-empty")).toBe(false);
    expect(container.querySelector(".workbench-tab[data-new]")).not.toBeNull();
    expect(container.querySelector(".workbench-launcher")).not.toBeNull();

    // Closing the last real tab returns the workbench to the compact empty launcher state.
    await userEvent.click(container.querySelector<HTMLElement>('[data-action="workbench.close"][data-target="file:README.md"]')!);
    await waitFor(() => expect(wb.hasAttribute("data-empty")).toBe(true));
  });

  it("connects the active docked workbench flush to the title bar with no top rounded corners", () => {
    expect(studioCss).toMatch(/\.pane:has\(> \.pbody\[data-dock\]\) > \.scroll\[data-pane="browser"\] \{ padding: 0; border-left: 1px solid var\(--hair\);/);
    expect(studioCss).toMatch(/\.pane:has\(> \.pbody\[data-dock\]\) > \.scroll\[data-pane="browser"\] > \.workbench \{ border: 0; border-radius: 0;/);
    expect(workbenchCss).toMatch(/\.pane:has\(> \.pbody\[data-dock\]\) > \.scroll\[data-pane="browser"\] \.workbench \{ border: 0; border-radius: 0; box-shadow: none; \}/);
    expect(workbenchCss).toMatch(/\.workbench\[data-empty\]\) \{ --dock-w: 0px; \}/);
    expect(workbenchCss).toMatch(/\.scroll\[data-pane="browser"\]:has\(> \.workbench\[data-empty\]\) \{\s*position: absolute; grid-area: auto;/);
  });
});
