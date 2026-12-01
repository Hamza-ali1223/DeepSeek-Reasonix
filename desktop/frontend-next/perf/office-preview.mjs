import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

// OFFICE_SAMPLES names a folder holding report.docx and sales.xlsx; OUT where the shots go.
const dir = process.env.OFFICE_SAMPLES;
const out = process.env.OUT ?? "/tmp";
assert.ok(dir, "set OFFICE_SAMPLES");
const files = process.env.OFFICE_SELECT === "1" ? {
  "sales.xlsx": { kind: "office", base64: readFileSync(join(dir, "sales.xlsx")).toString("base64") },
} : {
  "report.docx": { kind: "office", base64: readFileSync(join(dir, "report.docx")).toString("base64") },
  "sales.xlsx": { kind: "office", base64: readFileSync(join(dir, "sales.xlsx")).toString("base64") },
};
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
try {
  const viewports = process.env.OFFICE_SELECT === "1" ? [["light", 1440]] : [["light", 1440], ["dark", 1440], ["light", 390]];
  for (const [scheme, width] of viewports) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: scheme });
    const errors = [];
    const requests = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("request", (req) => requests.push(req.url()));
    await page.goto(process.env.PERF_URL ?? "http://127.0.0.1:4399/perf.html?pref=zh", { waitUntil: "networkidle" });
    await page.waitForFunction(() => window.__panes?.() > 0);
    await page.evaluate((files) => {
      window.__previewFiles(files);
      window.__feed({ kind: "turn_started", authoredTurn: 1, msgIndex: 0, text: "整理季度报告" });
      window.__feed({ kind: "tool_dispatch", tool: { id: "present", name: "present_files", readOnly: true } });
      window.__feed({ kind: "tool_result", tool: { id: "present", name: "present_files", readOnly: true,
        output: "Presented files", deliveries: Object.keys(files).map((path) => ({ path, description: "季度材料" })) } });
      window.__feed({ kind: "text", text: "报告和表格已经生成。" });
      window.__feed({ kind: "turn_done" });
    }, files);
    for (const name of process.env.OFFICE_SELECT === "1" || width < 600 ? ["sales.xlsx"] : ["report.docx", "sales.xlsx"]) {
      await page.locator(".delivery-open").filter({ hasText: name }).click();
      const frame = page.frameLocator('iframe[title="Office 文档预览"]');
      await frame.locator(name.endsWith("docx") ? "section.docx" : "table").first().waitFor({ timeout: 15000 });
      const sandbox = await page.locator('iframe[title="Office 文档预览"]').getAttribute("sandbox");
      assert.equal(sandbox, "allow-same-origin");
      assert.doesNotMatch(sandbox, /allow-scripts|allow-forms|allow-popups|allow-top-navigation/);
      assert.match(await frame.locator("meta[http-equiv='Content-Security-Policy']").getAttribute("content"), /script-src 'none'/);
      if (process.env.OFFICE_SELECT === "1") {
        const first = frame.locator('td[data-cell="A1"]');
        const last = frame.locator('td[data-cell="B1"]');
        const a = await first.boundingBox();
        const b = await last.boundingBox();
        assert.ok(a && b, "sample workbook exposes A1 and B1");
        await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
        await page.mouse.down();
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        await page.mouse.up();
        await page.getByRole("button", { name: /加入对话/ }).click();
        const input = page.getByRole("combobox", { name: "任务输入" });
        await input.fill("Check the selected cells");
        await input.press("Enter");
        await page.waitForFunction(() => window.__sent?.some((text) => text.includes('cells A1:B1') && text.includes("Check the selected cells")));
        const sent = await page.evaluate(() => window.__sent?.at(-1) ?? "");
        assert.match(sent, /> .+\t.+/);
      }
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(out, `office-${name.split(".")[1]}-${scheme}-${width}.png`) });
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(requests.filter((u) => !u.startsWith("http://127.0.0.1") && !u.startsWith("http://localhost") && !u.startsWith("data:") && !u.startsWith("blob:")), []);
    await page.close();
  }
} finally {
  await browser.close();
}
