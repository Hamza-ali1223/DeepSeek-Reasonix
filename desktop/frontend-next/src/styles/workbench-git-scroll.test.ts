import { expect, it } from "vitest";
import views from "./explorer-views.css?raw";
import studio from "./studio.css?raw";
import graph from "./gitgraph.css?raw";

const rule = (css: string, selector: string): string => {
  const at = css.indexOf(selector + " {");
  return at < 0 ? "" : css.slice(at, css.indexOf("}", at));
};

// Each view fills the column and scrolls its own list, so the bar under it stays
// on screen however many rows there are.
it("gives each view the column's height and lets only its list scroll", () => {
  expect(rule(views, ".explorer-view")).toMatch(/flex:\s*1;\s*min-height:\s*0/);
  expect(rule(views, ".explorer-bar")).toMatch(/flex:\s*none/);
  for (const list of [rule(studio, ".workbench-changes-list"), rule(graph, ".workbench-history")]) {
    expect(list).toMatch(/flex:\s*1;\s*min-height:\s*0/);
    expect(list).toMatch(/overflow-y:\s*auto/);
  }
});
