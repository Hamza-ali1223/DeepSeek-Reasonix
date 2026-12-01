import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "../../i18n";
import { StudioIcon } from "../StudioIcon";
import { staticDocument } from "./staticDocument";
import { readWorkbook, SHEET_COLUMN_LIMIT, SHEET_ROW_LIMIT, type SheetView } from "./officeSheet";
import { fitZoom, readWordDocument, type WordView } from "./officeWord";
import { cellRange, indexCells, sheetSelection, updateCellMarks, wordSelection, type CellRange, type OfficeSelection } from "./officeSelection";
import { listenAction } from "../listen";
import type { DocumentViewState } from "./viewState";

type Parsed = { kind: "word"; word: WordView } | { kind: "sheets"; sheets: SheetView[] } | { kind: "failed" };

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export default function OfficePreview({ data, path, view, onQuote }: { data: ArrayBuffer; path: string; view: DocumentViewState; onQuote?: (text: string, source: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const unwatch = useRef<(() => void)[]>([]);
  const anchor = useRef("");
  const range = useRef<CellRange | undefined>(undefined);
  const cells = useRef<ReturnType<typeof indexCells> | undefined>(undefined);
  const [picked, setPicked] = useState<{ kind: "word"; selection: OfficeSelection; source: ArrayBuffer } | { kind: "sheet"; a: string; b: string; label: string; sheet: string; source: ArrayBuffer }>();
  const [generation, updateGeneration] = useState(0);
  const canQuote = Boolean(onQuote);
  const [parsed, setParsed] = useState<Parsed>();
  const [sheet, updateSheet] = useState(view.sheet ?? 0);
  const setSheet = (i: number) => { if (i === sheet) return; setPicked(undefined); anchor.current = ""; range.current = undefined; view.sheet = i; updateSheet(i); };
  const [box, width] = useWidth();
  const [chosen, updateZoom] = useState(view.zoom);
  const setZoom = (value: number | undefined) => { if (value === chosen) return; setPicked(undefined); anchor.current = ""; range.current = undefined; view.zoom = value; updateZoom(value); };
  useEffect(() => {
    let live = true;
    updateGeneration((n) => n + 1);
    setParsed(undefined);
    const read = /\.xlsx$/i.test(path)
      ? readWorkbook(data).then((sheets): Parsed => ({ kind: "sheets", sheets }))
      : readWordDocument(data).then((word): Parsed => ({ kind: "word", word }));
    read.catch((): Parsed => ({ kind: "failed" })).then((p) => { if (live) setParsed(p); });
    return () => { live = false; };
  }, [data, path]);
  const current = parsed?.kind === "sheets" ? parsed.sheets[Math.min(sheet, parsed.sheets.length - 1)] : undefined;
  const fit = parsed?.kind === "word" ? fitZoom(width, parsed.word.pageWidth) : 1;
  const zoom = chosen ?? fit;
  const html = parsed?.kind === "word" ? `<style>body{zoom:${zoom}}</style>${parsed.word.html}`
    : current && `<style>body{zoom:${zoom}}</style>${current.html}`;
  const doc = useMemo(() => html === undefined ? "" : staticDocument(html), [html]);

  useEffect(() => {
    setPicked(undefined);
    anchor.current = "";
    range.current = undefined;
    cells.current = undefined;
    return () => { unwatch.current.forEach((stop) => stop()); unwatch.current = []; };
  }, [data, path, current?.name, zoom]);

  const watchFrame = () => {
    unwatch.current.forEach((stop) => stop());
    unwatch.current = [];
    setPicked(undefined);
    const inner = frame.current?.contentDocument;
    if (!inner || !canQuote) return;
    if (parsed?.kind === "word") {
      const read = () => {
        const selection = wordSelection(inner);
        setPicked(selection ? { kind: "word", selection, source: data } : undefined);
      };
      unwatch.current = [
        listenAction(inner, "mouseup", { action: "document.select-text", listener: read }),
        listenAction(inner, "keyup", { action: "document.select-text", listener: read }),
      ];
      return;
    }
    if (!current) return;
    cells.current = indexCells(inner);
    const cellAt = (event: Event) => {
      if (!cells.current?.rows) cells.current = indexCells(inner);
      return (event.target as Element | null)?.closest?.("td[data-cell]")?.getAttribute("data-cell") ?? "";
    };
    const pick = (end: string) => {
      const next = cellRange(anchor.current, end);
      if (!next) return;
      updateCellMarks(cells.current!, range.current, next);
      range.current = next;
      setPicked({ kind: "sheet", a: anchor.current, b: end, label: t("workbench.sheet_range", { sheet: current.name, range: next.text }), sheet: current.name, source: data });
    };
    const down = (event: Event) => {
      if ((event as MouseEvent).button !== 0) return;
      const at = cellAt(event);
      if (!at) return;
      event.preventDefault();
      anchor.current = (event as MouseEvent).shiftKey && anchor.current ? anchor.current : at;
      pick(at);
    };
    const move = (event: Event) => {
      const at = cellAt(event);
      if (at && anchor.current && (event as MouseEvent).buttons & 1) pick(at);
    };
    unwatch.current = [
      listenAction(inner, "pointerdown", { action: "document.select-cells", listener: down }),
      listenAction(inner, "pointermove", { action: "document.select-cells", listener: move }),
    ];
  };
  useEffect(() => {
    watchFrame();
  }, [doc, parsed?.kind, current?.name, canQuote]);
  const addQuote = () => {
    if (!picked || !onQuote || picked.source !== data || (picked.kind === "sheet" && picked.sheet !== current?.name)) return;
    const selection = picked.kind === "word" ? picked.selection : current && frame.current?.contentDocument && sheetSelection(frame.current.contentDocument, current.name, picked.a, picked.b);
    if (selection) onQuote(selection.text, `${path} (${selection.position})`);
  };

  let body;
  if (!parsed) body = <p role="status">{t("common.loading")}</p>;
  else if (parsed.kind === "failed") body = <p role="alert">{t("chat.this_file_could_not_be")}</p>;
  else if (parsed.kind === "sheets" && !current) body = <p role="status">{t("chat.this_workbook_has_no_visible")}</p>;
  else body = <iframe key={JSON.stringify([path, generation, current?.name, zoom, canQuote])} ref={frame} onLoad={watchFrame} className="document-html document-office" title={t("common.office_document_preview")} sandbox={onQuote ? "allow-same-origin" : ""} srcDoc={doc} />;
  const step = (dir: 1 | -1) => setZoom(Math.min(3, Math.max(0.25, Math.round((zoom + dir * 0.1) * 100) / 100)));
  return <div className="document-office-view" ref={box}>
    {parsed && parsed.kind !== "failed" && (
      <div className="office-head">
        <span className="office-ro">{t("common.read_only")}</span>
        <span className="office-note">{t("chat.read_only_preview_macros_scripts")}</span>
        <span className="office-fill" />
        <button type="button" className="pdf-icon" data-action="document.zoom" data-target={path} aria-label={t("chat.zoom_out")} title={t("chat.zoom_out")} onClick={() => step(-1)}><StudioIcon name="minus" /></button>
        <span className="pdf-zoom">{Math.round(zoom * 100)}%</span>
        <button type="button" className="pdf-icon" data-action="document.zoom" data-target={path} aria-label={t("chat.zoom_in")} title={t("chat.zoom_in")} onClick={() => step(1)}><StudioIcon name="plus" /></button>
        {parsed.kind === "word" && (
          <button type="button" className="pdf-fit" data-action="document.zoom" data-target={path} aria-pressed={chosen === undefined} onClick={() => setZoom(undefined)}>
            <StudioIcon name="expand" />{t("chat.fit_width")}
          </button>
        )}
      </div>
    )}
    {body}
    {onQuote && parsed && parsed.kind !== "failed" && (
      <div className="document-controls">
        <button type="button" data-action="document.quote" data-target={path} disabled={!picked} onClick={addQuote}>
          {picked ? t("workbench.office_add_quote", { where: picked.kind === "word" ? picked.selection.label : picked.label }) : t(parsed.kind === "word" ? "workbench.office_select_text" : "workbench.office_select_cells")}
        </button>
      </div>
    )}
    {parsed?.kind === "sheets" && current && (
      <div className="office-sheets">
        <div role="tablist" aria-label={t("chat.sheets")}>
          {parsed.sheets.map((s, i) => (
            <button key={s.name} type="button" role="tab" aria-selected={s === current} data-action="document.sheet" data-target={s.name} onClick={() => setSheet(i)}>{s.name}</button>
          ))}
        </div>
        <span className="office-fill" />
        {current.clipped && <small>{t("chat.showing_the_first_rows_rows", { rows: SHEET_ROW_LIMIT, cols: SHEET_COLUMN_LIMIT })}</small>}
      </div>
    )}
  </div>;
}
