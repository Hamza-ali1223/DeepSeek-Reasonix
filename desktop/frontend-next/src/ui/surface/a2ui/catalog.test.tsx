// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { SurfaceMarkdown } from "./catalog";

describe("SurfaceMarkdown", () => {
  it("renders headings, bold, lists, inline code, and safe links", () => {
    const md = [
      "## Summary",
      "",
      "Use **strict** mode with `render_html`.",
      "",
      "- First item",
      "- [Docs](https://example.com/docs)",
    ].join("\n");
    const { container } = render(<SurfaceMarkdown value={md} />);
    expect(container.querySelector("h2")?.textContent).toBe("Summary");
    expect(container.querySelector("strong")?.textContent).toBe("strict");
    expect(container.querySelector("code")?.textContent).toBe("render_html");
    expect(container.querySelectorAll("li").length).toBe(2);
    const link = container.querySelector("a");
    expect(link?.getAttribute("href")).toBe("https://example.com/docs");
    expect(link?.getAttribute("rel")).toContain("noopener");
  });

  it("neutralizes raw script tags, img onerror handlers, and javascript: links", () => {
    const hostile = `<script>window.__xss=1</script><img src=x onerror="window.__xss=2">[click](javascript:alert(1))`;
    const { container } = render(<SurfaceMarkdown value={hostile} />);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
  });
});
