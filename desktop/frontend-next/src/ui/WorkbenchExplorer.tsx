import type { MouseEvent, ReactNode } from "react";
import { t } from "../i18n";
import type { AgentPort, WorkspaceChange } from "../port/port";
import { ExplorerResize } from "./ExplorerResize";
import { ExplorerViews } from "./ExplorerViews";
import { FileTray } from "./FileTray";
import { parseGrantedFile } from "./grantedfiles";
import { StudioIcon } from "./StudioIcon";
import type { ExplorerView } from "./useExplorerView";
import type { GitRepoList } from "./useGitRepos";
import { WorkbenchFileTree } from "./WorkbenchFileTree";
import type { TreeRow } from "./workbench_tree";

/** The workbench's left column: the workspace's head, then its changes, history
 *  or files. The panel owns what is open; this draws it. */
export function WorkbenchExplorer({ port, workspaceRoot, head, menu, open, view, onView, git, changes, wrote, remote, diffing, onDiff, onChanged, onOpenPage, onMenu,
  query, onQuery, failure, rows, collapsed, file, onFolder, onFile, onAddToChat }: {
  port: AgentPort;
  workspaceRoot: string;
  head: ReactNode;
  menu: ReactNode;
  open: boolean;
  view: ExplorerView;
  onView: (view: ExplorerView) => void;
  git: GitRepoList;
  changes: WorkspaceChange[];
  wrote: number;
  remote: boolean;
  // The path whose diff is on screen, and the path of the file that is; "" when none is.
  diffing: string;
  file: string;
  onDiff: (path: string) => void;
  onChanged?: () => void;
  onOpenPage?: () => void;
  onMenu: (e: MouseEvent<HTMLElement>, path: string, folder: boolean) => void;
  query: string;
  onQuery: (query: string) => void;
  failure: string;
  rows: TreeRow[];
  collapsed: Set<string>;
  onFolder: (path: string) => void;
  onFile: (path: string) => void;
  onAddToChat?: (reference: string) => void;
}) {
  return (
    <aside className="workbench-explorer">
      <ExplorerResize />
      {head}
      {failure && <div className="workbench-error" role="alert">{failure}</div>}
      <ExplorerViews key={workspaceRoot} port={port} workspaceRoot={workspaceRoot} view={view} onView={onView} repos={git.repos} failure={git.failure} onRetry={git.retry}
        changes={changes} wrote={wrote} current={diffing} onOpen={onDiff} onMenu={onMenu} onChanged={onChanged} remote={remote} open={open} onOpenPage={onOpenPage}
        files={(
          <>
            <label className="workbench-search">
              <StudioIcon name="search" />
              <input aria-label={t("workbench.search_files")} data-action="workbench.search" value={query}
                onChange={(e) => onQuery(e.target.value)} placeholder={t("workbench.search_files")} />
              {query && (
                <button data-action="workbench.clear-search" aria-label={t("common.clear_search")} onClick={() => onQuery("")}>
                  <StudioIcon name="close" />
                </button>
              )}
            </label>
            <WorkbenchFileTree rows={rows} collapsed={collapsed} workspaceRoot={workspaceRoot} changes={changes}
              current={file} onFolder={onFolder} onFile={onFile} onMenu={onMenu} />
            {onAddToChat && <FileTray current={parseGrantedFile(file) ? "" : file} onAdd={onAddToChat} />}
          </>
        )} />
      {menu}
    </aside>
  );
}
