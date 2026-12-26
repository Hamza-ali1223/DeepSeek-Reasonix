import { useEffect, useState, type MouseEvent } from "react";
import type { AgentPort, WorkspaceChange } from "../port/port";
import { useCommitCard } from "./CommitCard";
import { usePushCard } from "./GitPushCard";
import { PushTrack } from "./PushTrack";
import type { ExplorerView } from "./useExplorerView";
import { usePushPlan } from "./usePushPlan";
import { useRepoChanges } from "./useRepoChanges";
import { WorkbenchChanges } from "./WorkbenchChanges";
import { WorkbenchHistory } from "./WorkbenchHistory";

/** What every repository of the workspace is shown with. */
export interface RepoSurface {
  port: AgentPort;
  workspaceRoot?: string;
  // The workspace's own repository's changes, kept current by the pane. A folder
  // of projects has none of its own: each repository below it reads its own.
  changes: WorkspaceChange[];
  // Moves when the agent has written, so a repository the pane does not watch is read again.
  wrote: number;
  // The workspace-relative path whose diff is on screen, "" when none is.
  current: string;
  onOpen: (path: string) => void;
  onMenu?: (e: MouseEvent<HTMLElement>, path: string, folder: boolean) => void;
  onChanged?: () => void;
  remote: boolean;
  // Whether the explorer is on screen; what would be pushed is not read behind a closed one.
  open: boolean;
  onOpenPage?: () => void;
}

export interface GitCounts {
  changes: number;
  ahead: number;
}

const join = (repo: string, path: string) => (repo ? `${repo}/${path}` : path);

/** One repository's changes, to stage, discard and commit, and its history, to
 *  read and push. `view` is the one on screen; null while another repository is. */
export function WorkbenchGit({ port, workspaceRoot, changes: ownChanges, repo, branch, view, id, wrote, current, onOpen, onMenu, onChanged, remote, open, onOpenPage, onCounts }: RepoSurface & {
  repo: string;
  branch: string;
  view: ExplorerView | null;
  id: string;
  onCounts: (repo: string, counts: GitCounts) => void;
}) {
  const below = useRepoChanges(port, repo, repo !== "" && view !== null, wrote);
  const changes = repo ? below.changes : ownChanges;
  const refresh = repo ? below.reload : onChanged;
  const name = repo || undefined;
  const reading = view === "history";
  // Commits and pushes made here, which move the history without moving the changes.
  const [turns, setTurns] = useState(0);
  const plan = usePushPlan(port, name, open && view !== null && !remote, `${branch}:${wrote}:${changes.length}`, remote ? 0 : turns);
  const settled = () => {
    refresh?.();
    setTurns((n) => n + 1);
  };
  const commit = useCommitCard(port, settled, name);
  const push = usePushCard(port, name, settled);
  const ahead = plan?.ahead ?? 0;
  useEffect(() => onCounts(repo, { changes: changes.length, ahead }), [onCounts, repo, changes.length, ahead]);
  const inside = repo && current.startsWith(repo + "/") ? current.slice(repo.length + 1) : repo ? "" : current;
  const panel = (of: ExplorerView) => (view === null ? {} : { role: "tabpanel", id: `${id}-${of}`, "aria-labelledby": `${id}-tab-${of}` });
  return (
    <>
      <div className="explorer-view" data-repo={repo} hidden={view !== "changes"} {...panel("changes")}>
        <WorkbenchChanges port={port} workspaceRoot={workspaceRoot} repo={name} changes={changes} current={inside}
          onOpen={(path) => onOpen(join(repo, path))} onMenu={onMenu} onChanged={refresh} commit={commit} onOpenPage={repo ? undefined : onOpenPage} />
      </div>
      {!remote && (
        <div className="explorer-view" hidden={!reading} {...panel("history")}>
          <WorkbenchHistory port={port} repo={name} branch={branch} shown={reading} stamp={`${wrote}:${changes.length}:${turns}`} />
          {push.card}
          <PushTrack plan={plan} button={push.button} />
        </div>
      )}
    </>
  );
}
