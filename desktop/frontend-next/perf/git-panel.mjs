// The Git panel in the workbench: a workspace that is one repository shows the changes as a folder tree to stage,
// discard and commit, and on its own tab a history whose commits open into their files, with a push that is previewed
// before it is confirmed; a folder of projects shows the repository its picker names, each acting on its own.
import { chromium } from "playwright";

const BASE = process.env.PERF_URL ?? "http://localhost:4399/perf.html";
const shotDir = process.env.SHOTS;
const fails = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "  ok" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
  if (!ok) fails.push(name);
};

const browser = await chromium.launch();
try {
  for (const scheme of ["light", "dark"]) {
    for (const width of [1400, 700]) {
      const tag = `${scheme} ${width}px`;
      const open = async (query, lang = "zh") => {
        const page = await browser.newPage({ colorScheme: scheme, viewport: { width, height: 1000 }, locale: "zh-CN", reducedMotion: "reduce" });
        page.on("pageerror", (e) => fails.push("页面异常: " + e.message));
        await page.addInitScript(() => localStorage.setItem("rx-nav-rail", "on"));
        await page.goto(`${BASE}?pref=${lang}&ws=2&sess=3&turns=2${query}`, { waitUntil: "networkidle" });
        await page.waitForSelector(".app");
        await page.locator(`.navbtn[aria-label="${lang === "zh" ? "文件" : "Files"}"]`).first().click();
        await page.locator('[data-action-click="workbench.view"][data-value="changes"]').click();
        await page.waitForSelector(".workbench-changes");
        return page;
      };
      const view = (page, name) => page.locator(`[data-action-click="workbench.view"][data-value="${name}"]`).click();
      const shot = async (page, name) => {
        if (!shotDir) return;
        await page.mouse.move(width - 3, 995);
        await page.waitForTimeout(250);
        const box = await page.locator(".workbench-explorer").first().boundingBox();
        // At phone width the composer's toolbar is drawn over the foot of the column; the panel's own picture stops above it.
        await page.screenshot({ path: `${shotDir}/${scheme}-${width}-${name}.png`, clip: { x: box.x, y: box.y, width: box.width, height: box.height - (width <= 700 ? 150 : 0) } });
      };

      const one = await open("");
      const tree = await one.evaluate(() => ({
        folders: [...document.querySelectorAll(".workbench-change-folder")].length,
        rows: [...document.querySelectorAll('.workbench-change-row[data-action-click="workbench.diff"]')].length,
        overflow: document.querySelector(".workbench-explorer").scrollWidth > document.querySelector(".workbench-explorer").clientWidth + 1,
      }));
      check(`${tag}: the changes are a folder tree`, tree.folders >= 2 && tree.rows === 4, JSON.stringify(tree));
      check(`${tag}: the panel does not push sideways`, !tree.overflow);
      for (const lang of ["zh", "en"]) {
        const at = lang === "zh" ? one : await open("", "en");
        await view(at, "history");
        await at.waitForSelector(".explorer-tabs [data-value='history'] i");
        const cut = await at.evaluate(() => [...document.querySelectorAll(".explorer-tabs button > span")].filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent));
        check(`${tag}: every tab's name is whole beside its dot, ${lang}`, cut.length === 0, cut.join(" | "));
        const off = await at.evaluate(() => {
          const strip = document.querySelector(".explorer-tabs");
          const tab = strip.querySelector('[aria-selected="true"]').getBoundingClientRect();
          const pill = getComputedStyle(strip, "::before");
          return Math.max(Math.abs(strip.getBoundingClientRect().left + parseFloat(pill.left) - tab.left), Math.abs(parseFloat(pill.width) - tab.width));
        });
        check(`${tag}: the pill stands on the chosen tab, ${lang}`, off < 1, String(off));
        if (lang === "en") await at.close();
        else await view(at, "changes");
      }
      await shot(one, "changes");
      await one.locator('[data-action="workbench.discard"]').first().focus();
      await one.locator('[data-action="workbench.discard"]').first().click();
      await one.waitForSelector(".workbench-discard-ask");
      const ask = await one.evaluate(() => document.querySelector(".workbench-discard-ask").textContent);
      check(`${tag}: a discard asks first and says it cannot be undone`, ask.includes("无法恢复"));
      await shot(one, "discard");
      await one.getByRole("button", { name: "取消", exact: true }).first().click();
      await view(one, "history");
      await one.waitForSelector(".push-track-line i");
      const track = await one.evaluate(() => {
        const line = document.querySelector(".push-track-line");
        return { waiting: line.querySelectorAll("i").length, clear: line.hasAttribute("data-clear"), said: document.querySelector(".push-track .explorer-bar-say").textContent };
      });
      check(`${tag}: the track draws each commit that waits`, track.waiting === 2 && !track.clear && track.said.includes("2"), JSON.stringify(track));
      check(`${tag}: a commit's subject keeps its width beside branch labels`, await one.evaluate(() => [...document.querySelectorAll(".gh-subject")].every((el) => el.getBoundingClientRect().width >= 60)));
      check(`${tag}: a commit's row ends inside the column`, await one.evaluate(() => { const list = document.querySelector(".workbench-history"); return list.scrollWidth <= list.clientWidth; }));
      check(`${tag}: the history does not push sideways`, await one.evaluate(() => { const el = document.querySelector(".workbench-explorer"); return el.scrollWidth <= el.clientWidth + 1; }));
      await shot(one, "track");
      await one.getByRole("button", { name: "推送…" }).click();
      await one.waitForSelector(".push-card");
      const push = await one.evaluate(() => document.querySelector(".push-card").textContent);
      check(`${tag}: the push says where it goes before it goes`, push.includes("github.com") && push.includes("main → origin/main") && push.includes("从不强制推送"), push.slice(0, 120));
      await shot(one, "push");
      await one.getByRole("button", { name: "推送到 github.com", exact: false }).last().click();
      await one.waitForSelector('.push-card[data-phase="done"]');
      check(`${tag}: a confirmed push reports it`, (await one.locator(".push-card").textContent()).includes("已把 2 个提交推送到 github.com"));
      await shot(one, "pushed");
      await one.waitForSelector(".push-track-line[data-clear]");
      await one.getByRole("button", { name: /show the commit graph/ }).click();
      await one.getByRole("button", { name: /retry\.go/ }).last().click();
      await one.waitForSelector(".gh-diff");
      await shot(one, "history");
      await one.close();

      const many = await open("&git=multi");
      const pick = async (dir) => {
        await many.locator(".explorer-repo-button").click();
        await many.locator(`[data-action="workbench.repo"][data-value="${dir}"]`).click();
      };
      await many.locator(".explorer-repo-button").click();
      const names = await many.evaluate(() => [...document.querySelectorAll('[data-action="workbench.repo"]')].map((h) => h.textContent));
      check(`${tag}: the picker names every repository and its branch`, names.length === 3 && names[0].includes("api") && names[1].includes("feature/login"), names.join(" | "));
      check(`${tag}: a short repository name is shown whole`, await many.evaluate(() => { const b = document.querySelector(".explorer-repo-button b"); return b.scrollWidth <= b.clientWidth; }));
      await shot(many, "repos");
      await many.keyboard.press("Escape");
      await pick("web");
      const box = '[data-repo="web"]:not([hidden]) [data-action="workbench.stage"]';
      await many.locator(box).first().click();
      await many.waitForFunction((at) => document.querySelector(at)?.getAttribute("aria-checked") === "true", box);
      await pick("api");
      check(`${tag}: staging in one repository leaves the others as they were`, (await many.locator('[data-repo="api"]:not([hidden]) [data-action="workbench.stage"][aria-checked="true"]').count()) === 1);
      await many.close();
    }
  }
} finally {
  await browser.close();
}
if (fails.length) {
  console.error(`\n${fails.length} failed: ${fails.join("; ")}`);
  process.exit(1);
}
console.log("\nall passed");
