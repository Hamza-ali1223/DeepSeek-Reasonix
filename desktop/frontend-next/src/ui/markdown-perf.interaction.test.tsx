// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import "./testkit";
import { CodeBlock, FOLDED_LINES } from "./CodeBlock";

afterEach(cleanup);

describe("CodeBlock folded DOM size and expand/collapse (Issue #140)", () => {
  it("mounts only the visible folded preview lines when collapsed and restores all lines on expand", () => {
    const source = Array.from({ length: 300 }, (_, i) => `const line_${i} = ${i};`).join("\n");
    const { container } = render(
      <CodeBlock lang="ts" source={source}>
        <code>{source}</code>
      </CodeBlock>,
    );
    expect(container.querySelectorAll(".code-ln").length).toBe(FOLDED_LINES + 1);

    const toggle = container.querySelector<HTMLButtonElement>(".code-more")!;
    fireEvent.click(toggle);
    expect(container.querySelectorAll(".code-ln").length).toBe(300);

    fireEvent.click(toggle);
    expect(container.querySelectorAll(".code-ln").length).toBe(FOLDED_LINES + 1);
  });
});
