import { useCallback, useId, useState, type ReactNode } from "react";
import { plural, t } from "../i18n";
import type { GitRepoRow } from "../port/workspace";
import { ExplorerTabs, type ExplorerTab } from "./ExplorerTabs";
import { RepoPicker } from "./RepoPicker";
import { StudioIcon } from "./StudioIcon";
import type { ExplorerView } from "./useExplorerView";
import { WorkbenchGit, type GitCounts, type RepoSurface } from "./WorkbenchGit";

interface Props extends RepoSurface {
  view: ExplorerView;
  onView: (view: ExplorerView) => void;
  repos: GitRepoRow[];
  // Why the repositories could not be listed, in words, and the way to ask again.
  failure?: string;
  onRetry?: () => void;
  files: ReactNode;
}

const OWN: GitRepoRow = { dir: "", name: "", branch: "", detached: false };

/** The explorer below its head: which repository, then its changes, its history
 *  or the workspace's files, one at a time. */
export function ExplorerViews({ view, onView, repos, failure = "", onRetry, files, ...surface }: Props) {
  const id = useId();
  const [picked, setPicked] = useState<string | null>(null);
  // Repositories looked at stay mounted, so a message half written in one is still there on return.
  const [seen, setSeen] = useState<string[]>([]);
  const [counts, setCounts] = useState<Record<string, GitCounts>>({});
  const count = useCallback((dir: string, next: GitCounts) => setCounts((all) => ({ ...all, [dir]: next })), []);
  // A list that could not be read shows the workspace as the one repository it
  // was before there was a list: the changes the pane holds are real.
  const listed = failure ? [repos.find((r) => r.dir === "") ?? OWN] : repos;
  const chosen = listed.find((r) => r.dir === picked) ?? listed.find((r) => !r.detached) ?? listed[0];
  const several = listed.length > 1 || (listed.length === 1 && listed[0].dir !== "");
  const { changes = 0, ahead = 0 } = (chosen && counts[chosen.dir]) ?? {};
  const tabs: ExplorerTab[] = !chosen ? [] : [
    { view: "changes", label: t("common.changes"), waits: changes ? plural(changes, "composer.n_1_file_changed", "composer.n_files_changed") : undefined },
    ...(surface.remote ? [] : [{
      view: "history" as const, label: t("workbench.history"),
      waits: ahead ? plural(ahead, "workbench.n_1_commit_waiting", "workbench.n_commits_waiting") : undefined,
    }]),
    { view: "files", label: t("common.files") },
  ];
  const shown = tabs.some((tab) => tab.view === view) ? view : "files";
  const choose = (dir: string) => {
    if (chosen) setSeen((all) => [...new Set([...all, chosen.dir, dir])]);
    setPicked(dir);
  };
  return (
    <>
      {failure && (
        <p className="refine-error workbench-stage-error" role="alert">
          {failure}
          {onRetry && <button type="button" className="btn sm" data-action="workbench.repos-reload" onClick={onRetry}>{t("common.read_again")}</button>}
        </p>
      )}
      {chosen && (several || chosen.branch) && (
        <div className="explorer-where">
          {several && <RepoPicker repos={listed} current={chosen} onPick={choose} />}
          {chosen.branch && <span className="gh-branch" title={chosen.branch}><StudioIcon name="branch" aria-hidden="true" /><span>{chosen.branch}</span></span>}
        </div>
      )}
      {tabs.length > 0 && <ExplorerTabs tabs={tabs} view={shown} id={id} onView={onView} />}
      {listed.filter((r) => r === chosen || seen.includes(r.dir)).map((r) => (
        <WorkbenchGit key={`repo:${r.dir}`} {...surface} repo={r.dir} branch={r.branch} view={r === chosen ? shown : null} id={id} onCounts={count} />
      ))}
      <div key="files" className="explorer-view" hidden={shown !== "files"}
        {...(tabs.length ? { role: "tabpanel", id: `${id}-files`, "aria-labelledby": `${id}-tab-files` } : {})}>
        {files}
      </div>
    </>
  );
}
