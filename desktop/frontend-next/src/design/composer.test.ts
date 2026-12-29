import { describe, expect, it } from "vitest";
import composer from "./composer.css?raw";
import design from "./design.css?raw";
import legacy from "../styles/legacy.css?raw";

const rule = (selector: string): string => {
  const at = composer.lastIndexOf("\n" + selector + " {");
  return at < 0 ? "" : composer.slice(at, composer.indexOf("}", at));
};

describe("the composer's model pill in a narrow conversation", () => {
  it("lets the model name give way, so the divider and level never spill out of the pill onto the send button", () => {
    const nm = rule(".compose .model-picker .nm");
    expect(nm).toMatch(/flex:\s*0 1 auto/);
    expect(nm).toMatch(/min-width:\s*0/);
    expect(nm).toMatch(/overflow:\s*hidden/);
    expect(nm).toMatch(/text-overflow:\s*ellipsis/);
  });

  it("keeps the pill as wide as the capped control allows, never wider than it", () => {
    expect(rule(".compose .turntools")).toMatch(/flex-wrap:\s*nowrap/);
    expect(rule(".compose .studio-model-group")).toMatch(/flex:\s*0 1 auto/);
    expect(rule(".compose .studio-model-group")).toMatch(/min-width:\s*0/);
    expect(rule(".compose .studio-model-control")).toMatch(/flex:\s*0 1 auto/);
    expect(rule(".compose .studio-model-control")).toMatch(/min-width:\s*0/);
    expect(composer).toMatch(/@container conversation \(max-width: 280px\)\s*\{\s*\.compose \.turntools \{ flex-wrap: wrap; \}/);
  });

  it("keeps everything but the name at its own size, and gives a narrow conversation room for the whole pill", () => {
    expect(rule(".compose .model-picker > :not(.nm)")).toMatch(/flex:\s*none/);
    expect(composer).toMatch(/@container conversation \(max-width: 720px\)\s*\{\s*\.compose \.studio-model-control \{ max-width: clamp\(84px, 40cqw, 220px\)/);
  });

  it("places @layer mantine below legacy and design so lazy-loaded mod surfaces never override composer typography", () => {
    expect(legacy).toMatch(/^@layer mantine, legacy, design;/);
    expect(design).toMatch(/^@layer mantine, legacy, design;/);
  });

  it("frames composer mod slot bands cleanly with compact metadata typography", () => {
    expect(rule(".compose .slotrail")).toMatch(/border:\s*1px solid var\(--hair\)/);
    expect(rule(".compose .slotrail .xv-t")).toMatch(/var\(--fs-meta\)/);
  });
});
