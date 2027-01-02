import { createElement, memo, useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n";
import { StudioIcon } from "./StudioIcon";
import { ImagePreview } from "./ImagePreview";
import { PasteKeep, type PasteChip } from "./pastekeep";
import { fileAppearance } from "./document/FileTypeIcon";
import { useDismiss } from "./dismiss";
import { countLines } from "./intake";
import { beside, pinToViewport, useFollow } from "./place";
import { chipName, isPicture, quoteBlock, type Chip } from "./composerChips";

type QuoteChip = Extract<Chip, { k: "quote" }>;

function firstLine(body: string): string {
  return body.split("\n").map((l) => l.trim()).find(Boolean) ?? body.trim();
}

function QuoteEditor({
  chip,
  anchor,
  onUpdate,
  onInsert,
  onClose,
}: {
  chip: QuoteChip;
  anchor: RefObject<HTMLButtonElement | null>;
  onUpdate: (patch: Partial<QuoteChip>) => void;
  onInsert: () => void;
  onClose: () => void;
}) {
  const pop = useRef<HTMLDivElement>(null);
  const noteInput = useRef<HTMLInputElement>(null);
  const close = useCallback(() => onClose(), [onClose]);
  useDismiss(true, pop, close, anchor);

  const place = useCallback(() => {
    const el = pop.current;
    const from = anchor.current;
    if (!el || !from) return;
    const rect = from.getBoundingClientRect();
    const top = beside(rect, el.getBoundingClientRect().height || 220, innerHeight, "above", 8);
    pinToViewport(el, rect.left, top, 8);
  }, [anchor]);
  useFollow(true, place, chip.id, { anchor, container: pop });

  useEffect(() => {
    noteInput.current?.focus();
    const trigger = anchor.current;
    return () => {
      if (pop.current?.contains(document.activeElement)) trigger?.focus();
    };
  }, [anchor]);

  const label = chipName(chip);
  return createPortal(
    <div className="tray-pop" ref={pop} role="dialog" aria-label={t("composer.edit_context")}>
      <div className="tray-pop-hd">
        <span className="tray-pop-src" title={label}>{label}</span>
        <span className="tray-pop-len">{chip.lines}L</span>
        <button
          type="button"
          className="tray-pop-act"
          data-action="composer.quote-insert"
          onClick={() => { onInsert(); onClose(); }}
        >
          {t("composer.n_lines_put_it_back", { n: chip.lines })}
        </button>
        <button type="button" className="tray-pop-done" data-action="layer.dismiss" onClick={onClose}>
          {t("common.done")}
        </button>
      </div>
      <input
        ref={noteInput}
        type="text"
        className="tray-pop-note"
        data-action="composer.quote-note"
        aria-label={t("composer.context_note_label")}
        value={chip.note ?? ""}
        placeholder={t("composer.context_note_placeholder")}
        onChange={(e) => onUpdate({ note: e.target.value })}
      />
      <textarea
        className="tray-pop-body"
        data-action="composer.quote-body"
        aria-label={t("composer.context_body_label")}
        rows={5}
        value={chip.body}
        onChange={(e) => onUpdate({ body: e.target.value, lines: countLines(e.target.value) })}
      />
    </div>,
    document.body,
  );
}

function QuoteCard({
  chip,
  editing,
  onToggleEdit,
  onCloseEdit,
  onUpdate,
  onInsert,
  onDiscard,
  onJumpToTurn,
}: {
  chip: QuoteChip;
  editing: boolean;
  onToggleEdit: () => void;
  onCloseEdit: () => void;
  onUpdate: (patch: Partial<QuoteChip>) => void;
  onInsert: () => void;
  onDiscard: () => void;
  onJumpToTurn?: (turn: number) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const label = chipName(chip);
  const close = useCallback(() => {
    onCloseEdit();
    if (!chip.body.trim()) onDiscard();
  }, [chip.body, onCloseEdit, onDiscard]);

  return (
    <div className="qchip">
      <div className="qchip-top">
        {chip.turn !== undefined && onJumpToTurn ? (
          <button
            type="button"
            className="qchip-src"
            data-action="composer.quote-jump"
            title={t("composer.jump_to_source")}
            onClick={() => onJumpToTurn(chip.turn!)}
          >
            <StudioIcon name="quote" /><span>{label}</span>
          </button>
        ) : (
          <span className="qchip-src"><StudioIcon name="quote" /><span>{label}</span></span>
        )}
        <span className="qchip-acts">
          <button
            type="button"
            className="qchip-btn"
            data-action="composer.quote-pin"
            aria-pressed={!!chip.pinned}
            aria-label={t(chip.pinned ? "composer.unpin_context" : "composer.pin_context")}
            title={t(chip.pinned ? "composer.unpin_context" : "composer.pin_context")}
            onClick={() => onUpdate({ pinned: !chip.pinned })}
          >
            <StudioIcon name="pin" />
          </button>
          <button
            type="button"
            className="qchip-btn"
            data-action="composer.quote-remove"
            aria-label={t("common.remove_name", { name: label })}
            onClick={() => { if (editing) onCloseEdit(); onDiscard(); }}
          >
            <StudioIcon name="close" />
          </button>
        </span>
      </div>
      <button
        ref={trigger}
        type="button"
        className="qchip-preview"
        data-action="composer.quote-edit"
        aria-expanded={editing}
        title={t("composer.edit_context")}
        onClick={onToggleEdit}
      >
        <span className="qchip-line">{chip.note ? `${chip.note} · ${firstLine(chip.body)}` : firstLine(chip.body)}</span>
        <span className="qchip-len">{chip.lines}L</span>
      </button>
      {editing && (
        <QuoteEditor
          chip={chip}
          anchor={trigger}
          onUpdate={onUpdate}
          onInsert={onInsert}
          onClose={close}
        />
      )}
    </div>
  );
}

export const ComposerTray = memo(function ComposerTray({
  shots,
  onDiscard,
  onRetry,
  onInsert,
  onKeepPaste,
  onUpdateQuote,
  onJumpToTurn,
}: {
  shots: Chip[];
  onDiscard: (c: Chip) => void;
  onRetry: (c: Extract<Chip, { k: "attachment" }>) => void;
  onInsert: (text: string) => void;
  onKeepPaste: (c: PasteChip) => void;
  onUpdateQuote: (id: string, patch: Partial<QuoteChip>) => void;
  onJumpToTurn?: (turn: number) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  if (shots.length === 0) return null;
  return (
    <ul className="shots">
      {shots.map((c, i) => (
        <li
          className="shot"
          key={c.id}
          data-kind={c.k}
          data-pinned={c.k === "quote" && c.pinned ? "" : undefined}
          data-state={c.k === "attachment" ? c.state : undefined}
          style={{ "--i": i } as React.CSSProperties}
        >
          {c.k === "attachment" ? (
            <>
              {isPicture(c) ? (
                <ImagePreview src={c.url} name={c.name} className="thumb">
                  <span aria-hidden="true" style={c.url ? { backgroundImage: `url(${c.url})` } : undefined} />
                </ImagePreview>
              ) : (
                <span className="glyph" aria-hidden="true">{createElement(fileAppearance(c.a?.path ?? c.name).icon, { size: 20, strokeWidth: 1.8 })}</span>
              )}
              <span className="meta">
                <span className="nm" title={c.a?.path ?? c.name}>{c.name}</span>
                {c.state === "adding" && <span className="sz live">{t("composer.adding")}</span>}
                {c.state === "ready" && <span className="sz">{isPicture(c) ? t("composer.image") : t("common.files")}</span>}
                {c.state === "failed" && c.error && <span className="why" title={c.error}>{c.error}</span>}
                {c.state === "failed" && (
                  <button className="retry" data-action="session.attach" onClick={() => onRetry(c)}>
                    {t("composer.could_not_add_retry")}
                  </button>
                )}
              </span>
            </>
          ) : c.k === "session" ? (
            <>
              <span className="glyph" aria-hidden="true"><StudioIcon name="history" /></span>
              <span className="meta">
                <span className="nm" title={c.title}>{c.title}</span>
                <span className="sz">{t("composer.past_conversation_read_only_reference")}</span>
              </span>
            </>
          ) : c.k === "quote" ? (
            <QuoteCard
              chip={c}
              editing={editing === c.id}
              onToggleEdit={() => setEditing((cur) => (cur === c.id ? null : c.id))}
              onCloseEdit={() => setEditing(null)}
              onUpdate={(patch) => onUpdateQuote(c.id, patch)}
              onInsert={() => { onDiscard(c); if (c.body.trim()) onInsert(quoteBlock(c)); }}
              onDiscard={() => onDiscard(c)}
              onJumpToTurn={onJumpToTurn}
            />
          ) : (
            <>
              <span className="glyph" aria-hidden="true"><StudioIcon name="file" /></span>
              <span className="meta">
                <span className="nm" title={c.body}>{chipName(c)}</span>
                <button className="undo" onClick={() => { onDiscard(c); onInsert(c.body); }}>
                  {t("composer.n_lines_put_it_back", { n: c.lines })}
                </button>
                <PasteKeep chip={c} onKeep={onKeepPaste} />
              </span>
            </>
          )}
          {c.k !== "quote" && (
            <button className="x" aria-label={t("common.remove_name", { name: chipName(c) })} onClick={() => onDiscard(c)}>
              <StudioIcon name="close" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
});
