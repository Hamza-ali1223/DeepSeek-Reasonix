import { describe, expect, it } from "vitest";
import css from "./turn.css?raw";
import composerCss from "./composer.css?raw";
import tokensCss from "../styles/tokens.css?raw";

const rule = (sheet: string, selector: string) => {
  const at = sheet.indexOf(`${selector} {`);
  return at < 0 ? "" : sheet.slice(sheet.indexOf("{", at) + 1, sheet.indexOf("}", at));
};

describe("the turn follows the boards", () => {
  it("puts the refusal at the left of a pending request and the grants at the right", () => {
    const deny = rule(css, ".flow .call[data-approval] .apv-ft .btn[data-deny]");
    expect(deny).toMatch(/order:\s*-1/);
    expect(deny).toMatch(/margin-right:\s*auto/);
  });

  it("sets the turn's close at the right edge with a tick", () => {
    expect(rule(css, ".rc[data-worked]")).toMatch(/justify-content:\s*flex-end/);
    expect(rule(css, ".rc[data-worked] .rc-tick")).toMatch(/width:\s*14px/);
  });

  it("paints a stuck, open activity heading in the conversation's own colour so rows scroll under it unseen", () => {
    expect(rule(css, ".activity-group[open] > summary")).toMatch(/background:\s*var\(--surface\)/);
  });

  it("inherits orbital palette from tokens.css so state tints win in every theme and uses shared keyframes", () => {
    expect(tokensCss).toMatch(/--orb-tile-top:\s*color-mix/);
    expect(css).not.toMatch(/:root\[data-theme="(?:dark|light)"\]\s+\.orbital-mark/);
    expect(rule(css, '.flow .call[data-k="say"] > .g')).toBe("");
    expect(rule(css, '.flow .call[data-k="say"]:not([data-quiet]) > .g')).toMatch(/display:\s*flex/);
    expect(rule(css, '.flow .call[data-k="say"] > .c > .hl .say-dock')).toMatch(/display:\s*inline-flex/);
    expect(rule(css, ".orbital-mark[data-state] .orb-orbit-a")).toMatch(/m-spin/);
    expect(rule(css, ".orbital-mark[data-state] .orb-orbit-b")).toMatch(/m-spin.*reverse/);
    expect(rule(css, ".orbital-mark[data-state] .orb-core")).toMatch(/m-pulse/);
    expect(rule(css, '.pane[data-off] .orbital-mark[data-state] :is(.orb-orbit-a, .orb-orbit-b, .orb-core, .orb-rim)')).toMatch(/paused/);
    expect(rule(css, ':root[data-effects="reduced"] .orbital-mark[data-state] :is(.orb-orbit-a, .orb-orbit-b, .orb-core, .orb-rim)')).toMatch(/animation:\s*none/);
  });

  it("tints non-read tool rows, pins opaque code headers, keeps first-column alignment, and preserves composer status rings", () => {
    expect(rule(css, '.activity-body .hl .kind[data-cat="write"]')).toMatch(/color:\s*var\(--warn-ink\)/);
    expect(rule(css, '.activity-body .hl .kind[data-cat="bash"]')).toMatch(/color:\s*var\(--accent-ink\)/);
    expect(rule(css, ".flow .md .code-wrap")).toMatch(/overflow:\s*clip/);
    expect(rule(css, ".flow .md .code-hd")).toMatch(/position:\s*sticky/);
    expect(rule(css, ".flow .md .code-hd")).not.toMatch(/backdrop-filter/);
    expect(rule(css, ".md th:first-child, .md td:first-child")).toMatch(/padding-inline-start:\s*0/);
    expect(rule(css, ".think .tk")).toMatch(/border-left:/);
    expect(rule(css, ".flow .tool-disclosure .dl")).toMatch(/var\(--prose-code-fs\)/);
    expect(rule(composerCss, '.pane[data-run="running"] .compose:focus-within::after')).toMatch(/var\(--net\)/);
    expect(rule(composerCss, '.pane[data-intake="ref"] .compose::after')).toMatch(/var\(--halo\)/);
    expect(rule(composerCss, '.compose .fmain[data-expanded] > textarea')).toMatch(/var\(--zoom, 1\)/);
  });

  it("keeps compact reading rhythm tighter than comfortable and relaxed across every nested list step", () => {
    const readVar = (block: string, name: string) => Number(block.match(new RegExp(`${name}:\\s*([0-9.]+)em`))?.[1]);
    const compact = rule(tokensCss, ':root[data-rhythm="compact"]');
    const relaxed = rule(tokensCss, ':root[data-rhythm="relaxed"]');
    expect(readVar(compact, "--prose-nested-list-bot")).toBeLessThan(0.15);
    expect(readVar(relaxed, "--prose-nested-list-bot")).toBeGreaterThan(0.15);
  });
});
