import { useEffect, type RefObject } from "react";
import { t } from "../i18n";
import { pushNote } from "../state/toasts";
import { ariaChord, chord, pressedChord, typingElsewhere } from "./keys";
import { listenAction } from "./listen";
import { copySelection, SelectionBar } from "./SelectionBar";
import { StudioIcon } from "./StudioIcon";
import { readFlowSelection, type FlowBarState } from "./useSelectionBar";

interface StageOptions {
  active: boolean;
  flow: RefObject<HTMLDivElement | null>;
  onStageReply: (text: string, itemId: string) => void;
  onStageSource: (text: string, source: string, kind: "tool" | "thinking") => void;
}

/** Ctrl/Cmd+L stages a settled transcript selection into the composer tray. */
export function useStageShortcut({ active, flow, onStageReply, onStageSource }: StageOptions) {
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || !pressedChord(e, "l")) return;
      if (typingElsewhere(e.target) || document.querySelector("dialog[open]")) return;
      const root = flow.current;
      const found = root ? readFlowSelection(root) : null;
      if (!found) return;
      e.preventDefault();
      if (found.kind === "reply") onStageReply(found.text, found.itemId);
      else onStageSource(found.text, found.source, found.kind);
      document.getSelection()?.removeAllRanges();
      pushNote(t("composer.staged_to_tray"));
    };
    return listenAction(window, "keydown", { action: "reply.quote", listener: onKey as EventListener });
  }, [active, flow, onStageReply, onStageSource]);
}

export function FlowSelectionBar({
  picked,
  onClear,
  onStageSource,
}: {
  picked: FlowBarState | null;
  onClear: () => void;
  onStageSource: (text: string, source: string, kind: "tool" | "thinking") => void;
}) {
  if (!picked) return null;
  return (
    <SelectionBar at={picked.at}>
      <button
        type="button"
        data-action-click="reply.quote"
        data-action-mousedown="reply.quote"
        data-key={chord("L")}
        aria-keyshortcuts={ariaChord("L")}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          onStageSource(picked.at.text, picked.source, picked.kind);
          document.getSelection()?.removeAllRanges();
          onClear();
        }}
      >
        <StudioIcon name="quote" /><span>{t("common.quote_selected_text")}</span>
      </button>
      <button
        type="button"
        data-action-click="reply.selection.copy"
        data-action-mousedown="reply.selection.copy"
        data-key={chord("C")}
        aria-keyshortcuts={ariaChord("C")}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => { copySelection(picked.at.text); onClear(); }}
      >
        <StudioIcon name="copy" /><span>{t("chat.copy_selected_text")}</span>
      </button>
    </SelectionBar>
  );
}
