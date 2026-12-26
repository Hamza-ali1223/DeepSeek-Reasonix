import { t } from "../i18n";
import type { GitRepoRow } from "../port/workspace";
import { Picker, type MenuItem } from "./Menu";
import { StudioIcon } from "./StudioIcon";

const item = (row: GitRepoRow): MenuItem => ({ value: row.dir, label: row.name || row.dir, right: row.branch });

/** Which of the workspace's repositories the explorer shows. Copies checked out
 *  at a commit rather than on a branch are grouped after the rest. */
export function RepoPicker({ repos, current, onPick }: { repos: GitRepoRow[]; current: GitRepoRow; onPick: (dir: string) => void }) {
  const copies = repos.filter((row) => row.detached);
  const items = repos.filter((row) => !row.detached).map(item);
  if (copies.length) {
    items.push({ value: "detached:", label: t("workbench.detached_copies"), header: true, divide: items.length > 0 }, ...copies.map(item));
  }
  const name = current.name || current.dir;
  return (
    <Picker wrapClassName="explorer-repo" className="explorer-repo-button" place="top" items={items} current={current.dir} onPick={onPick}
      data-action="workbench.repo" ariaLabel={t("workbench.choose_repository", { name })}
      label={<><b>{name}</b><StudioIcon name="down" aria-hidden="true" /></>} />
  );
}
