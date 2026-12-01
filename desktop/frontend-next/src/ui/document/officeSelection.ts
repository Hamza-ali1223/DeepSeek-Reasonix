import { t } from "../../i18n";
import { SHEET_COLUMN_LIMIT, SHEET_ROW_LIMIT } from "./officeSheet";

export interface OfficeSelection { text: string; position: string; label: string }
export interface CellRange { top: number; left: number; bottom: number; right: number; text: string }
const CELL = /^([A-Z]+)([1-9]\d*)$/;
const columnNumber = (s: string) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
function columnLetters(n: number): string {
  let s = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
const address = (r: number, c: number) => `${columnLetters(c)}${r}`;

export function cellRange(a: string, b: string): CellRange | undefined {
  const x = CELL.exec(a), y = CELL.exec(b);
  if (!x || !y) return undefined;
  const xRow = Number(x[2]), yRow = Number(y[2]), xCol = columnNumber(x[1]), yCol = columnNumber(y[1]);
  if (![xRow, yRow, xCol, yCol].every(Number.isSafeInteger) || Math.max(xRow, yRow) > SHEET_ROW_LIMIT || Math.max(xCol, yCol) > SHEET_COLUMN_LIMIT) return undefined;
  const top = Math.min(xRow, yRow), bottom = Math.max(xRow, yRow);
  const left = Math.min(xCol, yCol), right = Math.max(xCol, yCol);
  const start = address(top, left), end = address(bottom, right);
  return { top, left, bottom, right, text: start === end ? start : `${start}:${end}` };
}

export function sheetSelection(doc: Document, sheet: string, a: string, b: string): OfficeSelection | undefined {
  const range = cellRange(a, b);
  if (!range) return undefined;
  const cells = indexCells(doc);
  const rows: string[] = [];
  for (let r = range.top; r <= range.bottom; r++) {
    const row: string[] = [];
    for (let c = range.left; c <= range.right; c++) row.push(cellAt(cells, r, c)?.textContent ?? "");
    rows.push(row.join("\t"));
  }
  return { text: rows.join("\n"), position: `sheet "${sheet}", cells ${range.text}`, label: t("workbench.sheet_range", { sheet, range: range.text }) };
}

export interface CellIndex { rows?: HTMLCollectionOf<HTMLTableRowElement>; cache: Map<number, Map<string, Element>> }
export function indexCells(doc: Document): CellIndex {
  return { rows: doc.querySelector("tbody")?.rows, cache: new Map() };
}

function cellAt(cells: CellIndex, row: number, column: number): Element | undefined {
  let cellsInRow = cells.cache.get(row);
  if (!cellsInRow) {
    const cellsInRowElements = cells.rows?.[row - 1]?.cells;
    if (!cellsInRowElements) return undefined;
    cellsInRow = new Map([...cellsInRowElements].flatMap((el) => el.hasAttribute("data-cell") ? [[el.getAttribute("data-cell")!, el] as const] : []));
    cells.cache.set(row, cellsInRow);
  }
  return cellsInRow.get(address(row, column));
}

function eachRect(range: CellRange, cells: CellIndex, set: (cell: Element) => void): void {
  for (let r = range.top; r <= range.bottom; r++) for (let c = range.left; c <= range.right; c++) {
    const cell = cellAt(cells, r, c);
    if (cell) set(cell);
  }
}

function difference(source: CellRange, overlap: CellRange | undefined, cells: CellIndex, selected: boolean): void {
  if (!overlap) { eachRect(source, cells, (cell) => cell.classList.toggle("sel", selected)); return; }
  const strip = (top: number, left: number, bottom: number, right: number) => {
    if (top <= bottom && left <= right) eachRect({ ...source, top, left, bottom, right }, cells, (cell) => cell.classList.toggle("sel", selected));
  };
  strip(source.top, source.left, overlap.top - 1, source.right);
  strip(overlap.bottom + 1, source.left, source.bottom, source.right);
  strip(overlap.top, source.left, overlap.bottom, overlap.left - 1);
  strip(overlap.top, overlap.right + 1, overlap.bottom, source.right);
}

export function updateCellMarks(cells: CellIndex, previous: CellRange | undefined, next: CellRange | undefined): void {
  if (previous && next) {
    const top = Math.max(previous.top, next.top), left = Math.max(previous.left, next.left);
    const bottom = Math.min(previous.bottom, next.bottom), right = Math.min(previous.right, next.right);
    const overlap = top <= bottom && left <= right ? { ...previous, top, left, bottom, right } : undefined;
    difference(previous, overlap, cells, false);
    difference(next, overlap, cells, true);
  } else if (previous) difference(previous, undefined, cells, false);
  else if (next) difference(next, undefined, cells, true);
}

const bodyBlocks = (doc: Document) => [...doc.querySelectorAll("section.docx > article > *")];
function blockOf(blocks: Element[], node: Node | null): number {
  for (let el: Node | null = node; el; el = el.parentNode) {
    const at = blocks.indexOf(el as Element);
    if (at >= 0) return at + 1;
  }
  return 0;
}

export function wordSelection(doc: Document): OfficeSelection | undefined {
  const sel = doc.getSelection();
  const text = sel?.toString().trim();
  if (!sel || sel.isCollapsed || !text || sel.rangeCount === 0) return undefined;
  const range = sel.getRangeAt(0), blocks = bodyBlocks(doc);
  const first = blockOf(blocks, range.startContainer);
  let last = blockOf(blocks, range.endContainer);
  if (!first || !last) return undefined;
  if (last > first) {
    const tail = doc.createRange();
    tail.setStart(blocks[last - 1]!, 0);
    tail.setEnd(range.endContainer, range.endOffset);
    if (!tail.toString().trim()) last--;
  }
  return first === last
    ? { text, position: `body block ${first}`, label: t("workbench.office_body_block", { n: first }) }
    : { text, position: `body blocks ${first}-${last}`, label: t("workbench.office_body_blocks", { a: first, b: last }) };
}
