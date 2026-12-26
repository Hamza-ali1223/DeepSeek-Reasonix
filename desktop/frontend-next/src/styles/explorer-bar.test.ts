import { expect, it } from "vitest";
import css from "./explorer-views.css?raw";
import board from "../design/workbench.css?raw";

const rule = (sheet: string, selector: string): string => {
  const at = sheet.indexOf(selector + " {");
  return at < 0 ? "" : sheet.slice(at, sheet.indexOf("}", at));
};

it("wraps the bar's buttons onto a second line in a narrow explorer instead of overflowing sideways", () => {
  expect(rule(css, ".explorer-bar")).toMatch(/flex-wrap:\s*wrap/);
});

it("keeps a commit's subject some width beside long branch labels", () => {
  expect(rule(board, ".gh-row .gh-subject")).toMatch(/min-width:\s*\d+px/);
});

it("leaves a line that cuts long names tall enough for the tails of its letters", () => {
  for (const name of [".explorer-tabs button", ".explorer-repo-button", ".explorer-where .gh-branch", ".file-tray-files button"]) {
    const height = /font:[^;]*\/([\d.]+) /.exec(rule(css, name))?.[1];
    expect(Number(height), name).toBeGreaterThanOrEqual(1.4);
  }
});
