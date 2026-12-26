// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "./testkit";
import { MockPort } from "../port/mock";
import type { AgentPort, WorkspaceChange } from "../port/port";
import type { GitRepoRow } from "../port/workspace";
import { ExplorerViews } from "./ExplorerViews";
import { FileTray } from "./FileTray";
import type { ExplorerView } from "./useExplorerView";
import { useExplorerView } from "./useExplorerView";

beforeEach(() => localStorage.clear());
afterEach(cleanup);

const row = (dir: string, branch = "main", detached = false): GitRepoRow => ({ dir, name: dir || "ws", branch, detached });
const edited: WorkspaceChange[] = [
  { path: "a.go", status: "M", staged: true },
  { path: "b.go", status: "M", unstaged: true },
];

function Harness({ port, repos, changes, remote, start, open = true }: { open?: boolean; port: MockPort; repos: GitRepoRow[]; changes: WorkspaceChange[]; remote: boolean; start: ExplorerView }) {
  const [view, setView] = useState<ExplorerView>(start);
  return (
    <ExplorerViews port={port as unknown as AgentPort} view={view} onView={setView} repos={repos} changes={changes} wrote={0} current=""
      onOpen={() => {}} onChanged={() => {}} remote={remote} open={open} files={<button>tree-row</button>} />
  );
}
const draw = (over: Partial<Parameters<typeof Harness>[0]> = {}) => {
  const port = over.port ?? new MockPort();
  render(<Harness port={port} repos={[row("")]} changes={edited} remote={false} start="changes" {...over} />);
  return port;
};
const tab = (name: RegExp) => screen.getByRole("tab", { name });
const several = () => {
  const port = new MockPort();
  port.repoChanges = { api: [{ path: "main.go", status: "M", unstaged: true }], web: [{ path: "app.ts", status: "M", staged: true }] };
  return port;
};

describe("one view of the explorer shows at a time", () => {
  it("swaps the changes, the history and the files, each tied to its tab", async () => {
    draw();
    expect(screen.getByRole("tabpanel", { name: /改动/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "tree-row" })).toBeNull();
    await userEvent.click(tab(/^文件/));
    expect(tab(/^文件/).getAttribute("aria-selected")).toBe("true");
    expect(within(screen.getByRole("tabpanel", { name: /^文件/ })).getByRole("button", { name: "tree-row" })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "暂存 a.go" })).toBeNull();
    await userEvent.click(tab(/历史/));
    expect(await screen.findByRole("button", { name: /show the commit graph/ })).toBeTruthy();
  });

  it("moves between tabs with the arrow keys, Home and End, and keeps one tab stop", async () => {
    draw();
    tab(/改动/).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(tab(/历史/));
    await userEvent.keyboard("{End}");
    expect(document.activeElement).toBe(tab(/^文件/));
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(tab(/改动/));
    expect(screen.getAllByRole("tab").filter((el) => el.tabIndex === 0)).toHaveLength(1);
  });

  it("reads no history until its tab is opened", async () => {
    const port = new MockPort();
    const read = vi.spyOn(port, "workspaceGitLog");
    draw({ port });
    expect(read).not.toHaveBeenCalled();
    await userEvent.click(tab(/历史/));
    await waitFor(() => expect(read).toHaveBeenCalledOnce());
  });

  it("marks a tab where something waits with a dot that says what, and draws no number", async () => {
    draw();
    const said = (name: RegExp) => tab(name).querySelector("i")?.getAttribute("aria-label");
    expect(said(/^改动/)).toBe("2 个文件已更改");
    await waitFor(() => expect(said(/^历史/)).toBe("2 个提交待推送"));
    expect(said(/^文件/)).toBeUndefined();
    expect(screen.getByRole("tablist").textContent).toBe("改动历史文件");
  });

  it("draws no dot where nothing waits", async () => {
    const port = new MockPort();
    const plan = await port.pushPreview();
    const read = vi.spyOn(port, "pushPreview").mockResolvedValue({ ...plan, ahead: 0 });
    draw({ port, changes: [] });
    await waitFor(() => expect(read).toHaveBeenCalled());
    expect(document.querySelector(".explorer-tabs i")).toBeNull();
  });

  it("asks what would be pushed only while the explorer is on screen", async () => {
    const port = new MockPort();
    const read = vi.spyOn(port, "pushPreview");
    draw({ port, open: false });
    expect(read).not.toHaveBeenCalled();
    cleanup();
    draw({ port });
    await waitFor(() => expect(read).toHaveBeenCalledOnce());
  });

  it("offers the files alone for a folder git knows nothing about", () => {
    draw({ repos: [], changes: [] });
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.getByRole("button", { name: "tree-row" })).toBeTruthy();
  });

  it("offers neither history nor push where the workspace is remote", () => {
    draw({ remote: true });
    expect(screen.queryByRole("tab", { name: /历史/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "推送…" })).toBeNull();
  });
});

describe("each view carries only its own actions", () => {
  it("commits from the changes and pushes from the history", async () => {
    draw();
    expect(screen.getByRole("button", { name: "提交…" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "推送…" })).toBeNull();
    await userEvent.click(tab(/历史/));
    expect(screen.getByRole("button", { name: "推送…" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "提交…" })).toBeNull();
    await userEvent.click(tab(/^文件/));
    expect(screen.queryByRole("button", { name: "推送…" })).toBeNull();
    expect(screen.queryByRole("button", { name: "提交…" })).toBeNull();
  });

  it("says how much of the list the next commit will take", () => {
    draw();
    expect(screen.getByText("已暂存 1/2")).toBeTruthy();
  });

  it("keeps a half-written commit message through a look at another view", async () => {
    draw();
    await userEvent.click(screen.getByRole("button", { name: "提交…" }));
    const box = await screen.findByRole("textbox", { name: "提交说明" });
    await userEvent.clear(box);
    await userEvent.type(box, "mine");
    await userEvent.click(tab(/^文件/));
    await userEvent.click(tab(/改动/));
    expect((screen.getByRole("textbox", { name: "提交说明" }) as HTMLTextAreaElement).value).toBe("mine");
  });
});

describe("the push track", () => {
  it("says how many commits wait, and that none do once they are pushed", async () => {
    draw({ start: "history" });
    expect(await screen.findByText("2 个提交待推送")).toBeTruthy();
    expect(document.querySelector(".push-track-ends")!.textContent).toBe("mainorigin/main");
    await userEvent.click(screen.getByRole("button", { name: "推送…" }));
    await userEvent.click(await screen.findByRole("button", { name: "推送到 github.com" }));
    expect(await screen.findByText("origin/main 已有全部提交", undefined, { timeout: 3000 })).toBeTruthy();
  });

  it("keeps the push button in place when what would be pushed arrives, so a press under way is not lost", async () => {
    draw({ start: "history" });
    const button = screen.getByRole("button", { name: "推送…" });
    await screen.findByText("2 个提交待推送");
    expect(screen.getByRole("button", { name: "推送…" })).toBe(button);
  });

  it("keeps the newest answer when an older one arrives after it", async () => {
    const port = new MockPort();
    const plan = await port.pushPreview();
    let late!: (value: typeof plan) => void;
    vi.spyOn(port, "pushPreview")
      .mockImplementationOnce(() => new Promise((done) => { late = done; }))
      .mockResolvedValue({ ...plan, ahead: 0 });
    const props = { port: port as unknown as AgentPort, view: "history" as const, onView: () => {}, repos: [row("")], changes: edited, current: "", onOpen: () => {}, onChanged: () => {}, remote: false, open: true, files: null };
    const { rerender } = render(<ExplorerViews {...props} wrote={0} />);
    rerender(<ExplorerViews {...props} wrote={1} />);
    expect(await screen.findByText("origin/main 已有全部提交")).toBeTruthy();
    await act(async () => late({ ...plan, ahead: 3 }));
    expect(screen.getByText("origin/main 已有全部提交")).toBeTruthy();
  });

  it("claims nothing when what would be pushed cannot be read, and leaves the button to say why", async () => {
    const port = new MockPort();
    port.pushScript = "protocol";
    draw({ port, start: "history" });
    await screen.findByRole("button", { name: /show the commit graph/ });
    expect(screen.queryByText(/待推送/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "推送…" }));
    expect((await screen.findByRole("alert")).textContent).toContain("只支持 https、ssh 和 git://");
  });
});

describe("a folder of projects shows one repository at a time", () => {
  const choose = async (name: RegExp) => {
    await userEvent.click(screen.getByRole("button", { name: /选择仓库/ }));
    await userEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name }));
  };

  it("opens on the first repository and switches with the picker", async () => {
    draw({ port: several(), repos: [row("api"), row("web", "dev")], changes: [] });
    expect(await screen.findByRole("button", { name: /^M\s?main\.go/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^M\s?app\.ts/ })).toBeNull();
    await choose(/web/);
    expect(await screen.findByRole("button", { name: /^M\s?app\.ts/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^M\s?main\.go/ })).toBeNull();
    expect(document.querySelector(".explorer-where .gh-branch")!.textContent).toBe("dev");
  });

  it("does not read a repository nobody has looked at", async () => {
    const port = several();
    const read = vi.spyOn(port, "changes");
    draw({ port, repos: [row("api"), row("web")], changes: [] });
    await screen.findByRole("button", { name: /^M\s?main\.go/ });
    expect(read.mock.calls.map((c) => c[0])).toEqual(["api"]);
  });

  it("starts on a branch rather than a detached copy, and groups the copies under their own heading", async () => {
    draw({ port: several(), repos: [row("build-1", "9f2c41b", true), row("api")], changes: [] });
    expect(await screen.findByRole("button", { name: /^M\s?main\.go/ })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /选择仓库/ }));
    const menu = screen.getByRole("menu");
    const said = menu.textContent!;
    expect(said.indexOf("api")).toBeLessThan(said.indexOf("游离副本"));
    expect(said.indexOf("游离副本")).toBeLessThan(said.indexOf("build-1"));
  });

  it("keeps one repository's half-written message while another is looked at", async () => {
    draw({ port: several(), repos: [row("api"), row("web")], changes: [] });
    await screen.findByRole("button", { name: /^M\s?main\.go/ });
    await userEvent.click(screen.getByRole("button", { name: "提交…" }));
    const box = await screen.findByRole("textbox", { name: "提交说明" });
    await userEvent.clear(box);
    await userEvent.type(box, "mine");
    await choose(/web/);
    expect(screen.queryByRole("textbox", { name: "提交说明" })).toBeNull();
    await choose(/api/);
    expect((screen.getByRole("textbox", { name: "提交说明" }) as HTMLTextAreaElement).value).toBe("mine");
  });

  it("falls back to a repository that exists when the chosen one goes away", async () => {
    const port = several();
    const props = { port, changes: [], remote: false, start: "changes" as const };
    const { rerender } = render(<Harness {...props} repos={[row("api"), row("web")]} />);
    await choose(/web/);
    await screen.findByRole("button", { name: /^M\s?app\.ts/ });
    rerender(<Harness {...props} repos={[row("api")]} />);
    expect(await screen.findByRole("button", { name: /^M\s?main\.go/ })).toBeTruthy();
  });

  it("shows no picker for a workspace that is itself the repository", () => {
    draw();
    expect(screen.queryByRole("button", { name: /选择仓库/ })).toBeNull();
  });
});

describe("the view the explorer opens on", () => {
  const Probe = ({ changed, seen = true }: { changed: boolean; seen?: boolean }) => {
    const { view, pick, show } = useExplorerView(changed, seen);
    return <><output>{view}</output><button onClick={() => pick("history")}>pick</button><button onClick={() => show("files")}>show</button></>;
  };
  const now = () => screen.getByRole("status").textContent;

  it("is the changes when there are some and the files when there are none", () => {
    render(<Probe changed />);
    expect(now()).toBe("changes");
    cleanup();
    render(<Probe changed={false} />);
    expect(now()).toBe("files");
  });

  it("follows changes that arrive before it is seen, and does not move under a reader after", () => {
    const { rerender } = render(<Probe changed={false} seen={false} />);
    expect(now()).toBe("files");
    rerender(<Probe changed seen={false} />);
    expect(now()).toBe("changes");
    rerender(<Probe changed seen />);
    rerender(<Probe changed={false} seen />);
    expect(now()).toBe("changes");
  });

  it("is the one last picked by hand, and a view shown for a request is not remembered", async () => {
    render(<Probe changed />);
    await userEvent.click(screen.getByText("pick"));
    await userEvent.click(screen.getByText("show"));
    expect(now()).toBe("files");
    cleanup();
    render(<Probe changed />);
    expect(now()).toBe("history");
  });
});

describe("the files tray", () => {
  it("collects files as they are opened and adds them to the conversation together", async () => {
    const onAdd = vi.fn();
    const { rerender } = render(<FileTray current="src/a.go" onAdd={onAdd} />);
    await userEvent.click(screen.getByRole("button", { name: "放入 src/a.go" }));
    rerender(<FileTray current="my notes.md" onAdd={onAdd} />);
    await userEvent.click(screen.getByRole("button", { name: "放入 my notes.md" }));
    await userEvent.click(screen.getByRole("button", { name: "加入对话" }));
    expect(onAdd).toHaveBeenCalledExactlyOnceWith("@src/a.go @my\\ notes.md");
    expect(screen.queryByRole("button", { name: "移出 src/a.go" })).toBeNull();
  });

  it("adds the open file alone when nothing was collected", async () => {
    const onAdd = vi.fn();
    render(<FileTray current="src/a.go" onAdd={onAdd} />);
    await userEvent.click(screen.getByRole("button", { name: "加入对话" }));
    expect(onAdd).toHaveBeenCalledExactlyOnceWith("@src/a.go");
  });

  it("takes a file back out", async () => {
    render(<FileTray current="src/a.go" onAdd={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "放入 src/a.go" }));
    await userEvent.click(screen.getByRole("button", { name: "移出 src/a.go" }));
    expect(screen.getByRole("button", { name: "放入 src/a.go" })).toBeTruthy();
  });

  it("does not offer a name the conversation cannot refer to, and is absent with nothing to offer", () => {
    const { container, rerender } = render(<FileTray current="a:b.go" onAdd={() => {}} />);
    expect(container.textContent).toBe("");
    rerender(<FileTray current="" onAdd={() => {}} />);
    expect(container.textContent).toBe("");
  });
});
