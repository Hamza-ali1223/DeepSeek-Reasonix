// The context card opens on hover and holds buttons (compress now, manage MCP).
// Reaching them means crossing the gap between the meter and the card; a card
// that closes while the pointer is in that gap can never be used. Hover is a
// layout question, so it is asked of a real browser, with the pointer moving
// the way a hand does: in steps, through the gap.
import { chromium } from "playwright";

const BASE = process.env.PERF_URL ?? "http://localhost:4399/perf.html";
const fails = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "  ok" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
  if (!ok) fails.push(name);
};

const browser = await chromium.launch();
try {
  for (const scheme of ["light", "dark"]) {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, colorScheme: scheme, locale: "zh-CN" });
    const page = await ctx.newPage();
    await page.goto(BASE, { waitUntil: "networkidle" });
    await page.waitForSelector(".studio-meter-context", { timeout: 20000 });
    const trigger = page.locator(".studio-meter-context").first();
    const tb = await trigger.boundingBox();
    await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2);
    await page.waitForTimeout(250);
    const card = page.locator(".studio-context-anchor .chrome-context-card");
    check(`${scheme}: the card opens while the pointer is on the meter`, await card.isVisible());
    const target = card.locator("button, a").first();
    const cb = await target.boundingBox();
    // Up through the gap in small steps, then onto the card's own control.
    await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2, { steps: 40 });
    await page.waitForTimeout(250);
    check(`${scheme}: the card is still open after crossing the gap`, await card.isVisible());
    const hit = await target.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return at === el || el.contains(at);
    });
    check(`${scheme}: its first control takes the pointer`, hit);
    await ctx.close();
  }
  // The reading's design is picked from a menu of drawings, and every one of
  // them has to fit the row it is drawn in, down to a phone.
  for (const width of [1400, 390]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: "light", locale: "zh-CN" });
    const page = await ctx.newPage();
    await page.goto(BASE, { waitUntil: "networkidle" });
    await page.waitForSelector(".studio-meter-context", { timeout: 20000 });
    await page.keyboard.press("Control+,");
    const nav = page.locator("#prefs-appearance");
    await nav.waitFor({ state: "attached" });
    await nav.evaluate((el) => el.click());
    const trigger = page.locator("#set-context-bar button");
    await trigger.scrollIntoViewIfNeeded();
    await trigger.click();
    const rows = page.locator('.portmenu:not([hidden]) [data-action="appearance.context-bar"]');
    const looks = await rows.evaluateAll((els) => els.map((el) => el.dataset.value));
    check(`${width}: the menu offers every design`, looks.length === 17, looks.join(" "));
    const drawn = await rows.evaluateAll((els) => els.filter((el) => {
      const art = el.querySelector(".ctxgauge, .studio-context-ring")?.getBoundingClientRect();
      const row = el.getBoundingClientRect();
      return art && art.width >= 11 && art.left >= row.left && art.right <= row.right && row.right <= innerWidth;
    }).length);
    check(`${width}: each row holds its drawing`, drawn === looks.length, `${drawn}`);
    await page.keyboard.press("Escape");
    for (const look of looks) {
      await trigger.click();
      await page.locator(`.portmenu:not([hidden]) [data-value="${look}"]`).click();
      const seen = await page.evaluate(() => {
        const rail = document.querySelector(".studio-meterrail");
        const gauge = rail.querySelector(".ctxgauge, .studio-context-ring");
        return { look: gauge.getAttribute("data-look") ?? "circle", wide: rail.clientWidth > 0, over: rail.scrollWidth - rail.clientWidth, said: rail.querySelector(".studio-meter-context b").textContent };
      });
      check(`${width}: ${look} is drawn at once and the row still fits`, seen.look === look && seen.wide && seen.over <= 1 && /^\d+%$/.test(seen.said), JSON.stringify(seen));
    }
    await trigger.click();
    await page.locator('.portmenu:not([hidden]) [data-value="ruler"]').click();
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector(".studio-meter-context", { timeout: 20000 });
    check(`${width}: the choice outlives a reload`, await page.locator('.studio-meter-context [data-look="ruler"]').count() === 1);
    const moving = (motion) => page.emulateMedia({ reducedMotion: motion }).then(() => page.evaluate(() => {
      const bar = document.querySelector(".studio-meter-context .ctxgauge rect");
      getComputedStyle(bar).height;
      bar.setAttribute("height", String(Number(bar.getAttribute("height")) - 2));
      return bar.getAnimations().length;
    }));
    if (width === 1400) {
      check("a change of the reading moves the bar", await moving("no-preference") > 0);
      check("reduced motion sets it down at once", await moving("reduce") === 0);
    }
    await ctx.close();
  }
} finally {
  await browser.close();
}
if (fails.length) {
  console.error(`\n${fails.length} failed: ${fails.join("; ")}`);
  process.exit(1);
}
console.log("\nall passed");
