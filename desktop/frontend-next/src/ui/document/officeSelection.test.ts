// @vitest-environment jsdom
import { expect, it } from "vitest";
import { cellRange, indexCells, sheetSelection, updateCellMarks, wordSelection } from "./officeSelection";

it("normalizes cell addresses and rejects invalid selections", () => {
  expect(cellRange("D4", "B2")?.text).toBe("B2:D4");
  expect(cellRange("B4", "D2")?.text).toBe("B2:D4");
  expect(cellRange("C3", "C3")?.text).toBe("C3");
  expect(cellRange("Z1", "AB2")?.text).toBe("Z1:AB2");
  expect(cellRange("B2", "nope")).toBeUndefined();
  expect(cellRange("A1", "A2001")).toBeUndefined();
  expect(cellRange("A1", "GW1")).toBeUndefined();
});

it("updates only the changed part when a cell range contracts and reverses", () => {
  const doc = document.implementation.createHTMLDocument();
  doc.body.innerHTML = '<table><tbody><tr><td data-cell="A1"></td><td data-cell="B1"></td><td data-cell="C1"></td></tr>'
    + '<tr><td data-cell="A2"></td><td data-cell="B2"></td><td data-cell="C2"></td></tr></tbody></table>';
  const cells = indexCells(doc);
  const outer = cellRange("A1", "C2")!;
  updateCellMarks(cells, undefined, outer);
  updateCellMarks(cells, outer, cellRange("B1", "C2")!);
  expect(doc.querySelector('[data-cell="A1"]')!.classList.contains("sel")).toBe(false);
  expect(doc.querySelector('[data-cell="B2"]')!.classList.contains("sel")).toBe(true);
  updateCellMarks(cells, cellRange("B1", "C2")!, cellRange("A1", "B1")!);
  expect(doc.querySelector('[data-cell="A1"]')!.classList.contains("sel")).toBe(true);
  expect(doc.querySelector('[data-cell="B2"]')!.classList.contains("sel")).toBe(false);
});

it("extracts a sheet selection with blank and merged positions preserved", () => {
  const doc = document.implementation.createHTMLDocument();
  doc.body.innerHTML = '<table><tbody>'
    + '<tr><th>1</th><td data-cell="A1">Region</td><td data-cell="B1">Q3</td></tr>'
    + '<tr><th>2</th><td data-cell="A2">East</td><td data-cell="B2">1100</td></tr>'
    + '<tr><th>3</th><td data-cell="A3">West</td></tr>'
    + '</tbody></table>';
  expect(sheetSelection(doc, "Q3", "A1", "B3")).toMatchObject({
    text: "Region\tQ3\nEast\t1100\nWest\t",
    position: 'sheet "Q3", cells A1:B3',
  });
});

it("names Word body blocks covered by a selection, excluding headers", () => {
  const fixture = document.createElement("div");
  fixture.innerHTML = '<section class="docx"><header><p>Header</p></header><article>'
    + '<p id="b1">Title</p><p id="b2">First paragraph</p><table id="b3"><tr><td>Table</td></tr></table>'
    + '</article></section><section class="docx"><article><p id="b4">Second page</p></article></section>';
  document.body.append(fixture);
  const doc = document;
  const select = (from: string, to: string) => {
    const range = doc.createRange();
    const start = doc.getElementById(from)!.firstChild!;
    const end = doc.getElementById(to)!;
    range.setStart(start, 0);
    const endNode = end.querySelector("td")?.firstChild ?? end.firstChild!;
    range.setEnd(endNode, from === to ? endNode.textContent!.length : 1);
    doc.getSelection()!.removeAllRanges();
    doc.getSelection()!.addRange(range);
  };
  select("b2", "b2");
  expect(wordSelection(doc)).toMatchObject({ text: "First paragraph", position: "body block 2" });
  select("b2", "b4");
  expect(wordSelection(doc)?.position).toBe("body blocks 2-4");
  doc.getSelection()!.removeAllRanges();
  expect(wordSelection(doc)).toBeUndefined();
  fixture.remove();
});
