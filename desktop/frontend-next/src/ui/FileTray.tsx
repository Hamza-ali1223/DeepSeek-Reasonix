import { useState } from "react";
import { t } from "../i18n";
import { fileReference } from "./fileReference";
import { StudioIcon } from "./StudioIcon";

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** The files' foot: files put together for one message. `current` is the open
 *  file, offered until it is taken in; with nothing taken in it goes alone. */
export function FileTray({ current, onAdd }: { current: string; onAdd: (references: string) => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const offer = !picked.includes(current) && fileReference(current) ? current : "";
  if (!offer && picked.length === 0) return null;
  const add = () => {
    onAdd((picked.length ? picked : [offer]).map(fileReference).join(" "));
    setPicked([]);
  };
  return (
    <div className="explorer-bar file-tray" role="group" aria-label={t("workbench.files_for_the_conversation")}>
      <div className="file-tray-files">
        {picked.map((path) => (
          <button type="button" key={path} data-action="workbench.tray-drop" data-target={path} title={path}
            aria-label={t("workbench.tray_drop", { path })} onClick={() => setPicked((all) => all.filter((p) => p !== path))}>
            <StudioIcon name="close" aria-hidden="true" />
            <span>{nameOf(path)}</span>
          </button>
        ))}
        {offer && (
          <button type="button" data-offer="" data-action="workbench.tray-pick" data-target={offer} title={offer}
            aria-label={t("workbench.tray_pick", { path: offer })} onClick={() => setPicked((all) => [...all, offer])}>
            <StudioIcon name="plus" aria-hidden="true" />
            <span>{nameOf(offer)}</span>
          </button>
        )}
      </div>
      <button type="button" className="btn sm" data-primary data-action="workbench.tray-add" onClick={add}>{t("workbench.add_to_conversation")}</button>
    </div>
  );
}
