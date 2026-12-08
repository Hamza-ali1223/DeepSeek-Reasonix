import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n";
import { chord } from "./keys";
import { Group } from "./Group";
import { StudioIcon } from "./StudioIcon";

/** One row: the chord as this platform writes it, and what it does. */
export const KEYS: Array<[string, string]> = [
  [chord("F"), "settings.find_in_the_conversation"],
  [chord("K"), "settings.search_conversations"],
  [chord("B"), "session.collapse_sidebar"],
  [chord("1"), "session.show_conversation"],
  [chord("2"), "session.show_run_analysis"],
  [chord("3"), "session.show_workbench"],
  [chord("`"), "terminal.open"],
  [chord("L"), "settings.stage_selection_to_context"],
  [chord("Shift+X"), "settings.expand_or_collapse_composer"],
  [chord("/"), "settings.show_keyboard_shortcuts"],
  [`${chord("↑")} / ${chord("↓")}`, "settings.move_between_your_questions"],
  [chord("Shift+E"), "composer.refine_prompt"],
  [chord("Shift+F"), "settings.workbench_full_screen"],
  [`${chord("-")} / ${chord("+")} / ${chord("0")}`, "settings.make_the_interface_smaller_larger"],
  [chord("Enter"), "settings.send_when_the_send_key"],
  ["Enter / Shift+Enter", "settings.send_or_a_new_line"],
  ["Esc", "settings.close_the_open_panel"],
  ["← / → · Home", "settings.widen_a_divider_once_focused"],
];

/** Every chord the window answers to, on one screen.
 *
 *  Nothing here sets anything: it is a reference, so it carries no scope and no
 *  apply semantics. It lives beside the appearance settings because that is
 *  where someone goes when the window does not behave the way they expect. */
export function KeysSheet() {
  return (
    <Group
      id="keys"
      title={t("settings.keyboard_shortcuts")}
      hint={t("settings.all_shortcuts_incl_global_and_esc")}
    >
      {KEYS.map(([keys, what]) => (
        <div className="lrow keys-row" key={keys + what}>
          <span className="ds"><kbd>{keys}</kbd></span>
          <span className="tx"><span className="lb">{t(what)}</span></span>
        </div>
      ))}
    </Group>
  );
}

/** Quick modal presentation of the canonical `KEYS` catalog, opened by Ctrl+/. */
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const el = dialog.current;
    if (el && typeof el.showModal === "function" && !el.open) el.showModal();
    closeBtn.current?.focus();
    return () => {
      if (el?.open && typeof el.close === "function") el.close();
      previous?.focus?.();
    };
  }, []);

  return createPortal(
    <dialog
      ref={dialog}
      className="shortcut-sheet"
      aria-labelledby="shortcut-sheet-title"
      data-action-cancel="layer.dismiss"
      onCancel={(ev) => { ev.preventDefault(); onClose(); }}
      data-action-keydown="layer.dismiss"
      onKeyDown={(ev) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); onClose(); } }}
      data-action-click="layer.dismiss"
      onClick={(ev) => { if (ev.target === dialog.current) onClose(); }}
    >
      <div className="shortcut-hd">
        <h2 id="shortcut-sheet-title">{t("settings.keyboard_shortcuts")}</h2>
        <button
          ref={closeBtn}
          type="button"
          className="shortcut-close"
          data-action="layer.dismiss"
          aria-label={t("common.close")}
          onClick={onClose}
        >
          <StudioIcon name="close" />
        </button>
      </div>
      <ul className="shortcut-list">
        {KEYS.map(([keys, what]) => (
          <li className="shortcut-row" key={keys + what}>
            <span>{t(what)}</span>
            <kbd>{keys}</kbd>
          </li>
        ))}
      </ul>
    </dialog>,
    document.body,
  );
}
