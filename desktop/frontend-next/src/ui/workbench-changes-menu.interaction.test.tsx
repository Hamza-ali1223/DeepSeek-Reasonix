// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MockPort } from "../port/mock";
import type { WorkspaceChange } from "../port/port";
import { WorkbenchPanel } from "./WorkbenchPanel";
import "./testkit";

const change = (path: string, status = "M"): WorkspaceChange => ({ path, status, staged: false, unstaged: true });
const props = (port: MockPort, changes: WorkspaceChange[]) => ({
  port, workspaceRoot: "/work/project", tabs: [], manual: false, shown: true, scheme: "light" as const,
  changes, onCloseManual: vi.fn(), onSurfaces: vi.fn(), onExternal: vi.fn(), onAddToChat: vi.fn(),
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("offers the file menu on a changed file, with the path the tree would give", async () => {
  const port = new MockPort();
  vi.spyOn(port, "workspaceFiles").mockResolvedValue({ files: [], directories: [] });
  render(<WorkbenchPanel {...props(port, [change("web/src/prototype.html", "A")])} />);
  const row = await screen.findByTitle("web/src/prototype.html");
  fireEvent.contextMenu(row);
  expect(await screen.findByRole("menuitem", { name: "复制路径" })).toBeTruthy();
  expect(screen.getByRole("menuitem", { name: "复制引用" })).toBeTruthy();
});

it("reveals the changed file in the file manager from its menu", async () => {
  const port = new MockPort();
  vi.spyOn(port, "workspaceFiles").mockResolvedValue({ files: [], directories: [] });
  vi.spyOn(port, "revealsFiles").mockReturnValue(true);
  const reveal = vi.spyOn(port, "revealInFileManager").mockResolvedValue(undefined);
  render(<WorkbenchPanel {...props(port, [change("a/b.ts")])} />);
  fireEvent.contextMenu(await screen.findByTitle("a/b.ts"));
  fireEvent.click(await screen.findByRole("menuitem", { name: /在访达中显示|在文件资源管理器中显示|在系统文件管理器中显示/ }));
  await waitFor(() => expect(reveal).toHaveBeenCalledWith("a/b.ts"));
});

it("leaves a plain click on a changed file opening its diff", async () => {
  const port = new MockPort();
  vi.spyOn(port, "workspaceFiles").mockResolvedValue({ files: [], directories: [] });
  const diff = vi.spyOn(port, "changeDiff");
  render(<WorkbenchPanel {...props(port, [change("a/b.ts")])} />);
  fireEvent.click(await screen.findByTitle("a/b.ts"));
  expect(screen.queryByRole("menuitem", { name: "复制路径" })).toBeNull();
  await waitFor(() => expect(diff).toHaveBeenCalledWith("a/b.ts"));
});

it("offers the same menu on a changed folder without changing its fold behavior", async () => {
  const port = new MockPort();
  vi.spyOn(port, "workspaceFiles").mockResolvedValue({ files: [], directories: [] });
  render(<WorkbenchPanel {...props(port, [change("src/a.ts")])} />);
  const folder = await waitFor(() => {
    const found = document.querySelector<HTMLButtonElement>('.workbench-folder-row[data-target="src"]');
    expect(found).toBeTruthy();
    return found!;
  });
  fireEvent.contextMenu(folder);
  expect(await screen.findByRole("menuitem", { name: "复制路径" })).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.click(folder);
  expect(folder.getAttribute("aria-expanded")).toBe("false");
});

it("uses the workspace-relative path in a nested repository's file menu", async () => {
  const port = new MockPort();
  vi.spyOn(port, "workspaceFiles").mockResolvedValue({ files: [], directories: [] });
  port.repoRows = [{ dir: "apps/site", name: "site", branch: "main", detached: false }];
  port.repoChanges = { "apps/site": [change("README.md")] };
  render(<WorkbenchPanel {...props(port, [])} />);
  const row = await waitFor(() => {
    const found = document.querySelector<HTMLButtonElement>('[data-repo="apps/site"] [data-action-click="workbench.diff"]');
    expect(found).toBeTruthy();
    return found!;
  });
  fireEvent.contextMenu(row);
  const copy = await screen.findByRole("menuitem", { name: "复制路径" });
  expect(copy.getAttribute("data-target")).toBe("apps/site/README.md");
});

it("does not offer a local reveal action for a remote changed file", async () => {
  const port = new MockPort();
  vi.spyOn(port, "workspaceFiles").mockResolvedValue({ files: [], directories: [] });
  vi.spyOn(port, "revealsFiles").mockReturnValue(true);
  const reveal = vi.spyOn(port, "revealInFileManager");
  render(<WorkbenchPanel {...props(port, [change("a/b.ts")])} remote />);
  await waitFor(() => expect(document.querySelector(".workbench-no-files")).toBeTruthy());
  const row = await waitFor(() => {
    const found = document.querySelector<HTMLElement>('.workbench-change-row[title="a/b.ts"]');
    expect(found).toBeTruthy();
    return found!;
  });
  fireEvent.contextMenu(row);
  expect(await screen.findByRole("menuitem", { name: "复制路径" })).toBeTruthy();
  expect(screen.queryByRole("menuitem", { name: /在访达中显示|在文件资源管理器中显示|在系统文件管理器中显示/ })).toBeNull();
  expect(reveal).not.toHaveBeenCalled();
});
