import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gatherFragments, validateNotesContent } from "./gather-studio-release-notes.mjs";

const execFileAsync = promisify(execFile);
const scriptPath = fileURLToPath(new URL("./gather-studio-release-notes.mjs", import.meta.url));

test("gathers bilingual fragments in numeric order and canonical heading order", () => {
  const { markdown, consumedNames } = gatherFragments({
    version: "4.1.0",
    fragments: [
      {
        name: "12-fix.md",
        content: `## 修复

- 修复窗口闪退 #12

---

<!-- lang:en -->

## Fixed

- Fix window crash #12
`,
      },
      {
        name: "3-feature.md",
        content: `## 新增

- 新增快捷栏 #3

## 升级须知

- 升级前备份配置 #3

---

<!-- lang:en -->

## New

- Add quick bar #3

## Upgrade notes

- Back up config before upgrading #3
`,
      },
    ],
  });

  assert.deepEqual(consumedNames, ["3-feature.md", "12-fix.md"]);
  assert.equal(
    markdown,
    `本版收录 4.1.0 的已合并改动，共 3 条更新说明。

## 新增

- 新增快捷栏 #3

## 修复

- 修复窗口闪退 #12

## 升级须知

- 升级前备份配置 #3

---

<!-- lang:en -->

This release includes 3 merged note item(s) for 4.1.0.

## New

- Add quick bar #3

## Fixed

- Fix window crash #12

## Upgrade notes

- Back up config before upgrading #3
`,
  );
});

test("reuses the summary when there is a single fragment", () => {
  const { markdown } = gatherFragments({
    version: "4.0.3",
    fragments: [
      {
        name: "23-approval.md",
        content: `本版改进工作区写入确认。

## 新增

- 新增写入确认卡 #23

---

<!-- lang:en -->

This release improves workspace write confirmation.

## New

- Add write confirmation card #23
`,
      },
    ],
  });

  assert.match(markdown, /^本版改进工作区写入确认。\n\n## 新增\n/);
  assert.match(markdown, /<!-- lang:en -->\n\nThis release improves workspace write confirmation\.\n\n## New\n/);
});

test("splits inline bilingual bullet fragments and merges them with <!-- lang:en --> fragments", () => {
  const { markdown, consumedNames } = gatherFragments({
    version: "4.3.0",
    fragments: [
      {
        name: "120-explorer-tabs.md",
        content: `- 改进：工作台资源管理器一次只显示一个仓库的一个视图 (#120)。
- 修复：提交历史里很长的分支标签不再把提交标题挤没 (#120)。
- Improved: the Workbench Explorer shows one view of one repository at a time (#120).
- Fixed: long branch labels in the commit history no longer push a commit's subject out of its row (#120).
`,
      },
      {
        name: "122-context-bar.md",
        content: `- 新增：上下文用量改用条形显示 (#122)。
- Added: the context reading under the message box is now a bar (#122).
`,
      },
      {
        name: "130-structured.md",
        content: `## 移除

- 移除旧设置项 #130

---

<!-- lang:en -->

## Removed

- Remove legacy setting #130
`,
      },
    ],
  });

  assert.deepEqual(consumedNames, [
    "120-explorer-tabs.md",
    "122-context-bar.md",
    "130-structured.md",
  ]);
  const [zhPart, enPart] = markdown.split("<!-- lang:en -->");
  assert.ok(enPart, "expected <!-- lang:en --> section for inline bilingual bullets");
  assert.match(zhPart, /## 新增\n\n- 新增：上下文用量改用条形显示 \(#122\)。/);
  assert.match(zhPart, /## 变更\n\n- 改进：工作台资源管理器一次只显示一个仓库的一个视图 \(#120\)。/);
  assert.match(zhPart, /## 修复\n\n- 修复：提交历史里很长的分支标签不再把提交标题挤没 \(#120\)。/);
  assert.match(zhPart, /## 移除\n\n- 移除旧设置项 #130/);
  assert.doesNotMatch(zhPart, /Improved:|Fixed:|Added:/);

  assert.match(enPart, /## New\n\n- Added: the context reading under the message box is now a bar \(#122\)\./);
  assert.match(enPart, /## Changed\n\n- Improved: the Workbench Explorer shows one view of one repository at a time \(#120\)\./);
  assert.match(enPart, /## Fixed\n\n- Fixed: long branch labels in the commit history no longer push a commit's subject out of its row \(#120\)\./);
  assert.match(enPart, /## Removed\n\n- Remove legacy setting #130/);
  assert.doesNotMatch(enPart, /新增：|改进：|修复：/);
});

test("places ungrouped list items under Changed instead of dropping them", () => {
  const { markdown } = gatherFragments({
    version: "4.2.0",
    fragments: [
      {
        name: "1-plain.md",
        content: `- 调整提示文案 #1\n`,
      },
    ],
  });

  assert.match(markdown, /## 变更\n\n- 调整提示文案 #1\n/);
  assert.doesNotMatch(markdown, /<!-- lang:en -->/);
});

test("rejects invalid semver and oversized output", () => {
  assert.throws(
    () =>
      gatherFragments({
        version: "4.1.0-rc.1",
        fragments: [{ name: "1.md", content: "- item #1\n" }],
      }),
    /invalid release version/,
  );

  assert.throws(() => validateNotesContent("a".repeat(262145)), /262144-byte/);
  assert.throws(() => validateNotesContent("   \n"), /empty/);
});

test("CLI writes outputs and reports has_fragments=false when directory is empty", async () => {
  const dir = await mkdtemp(join(tmpdir(), "reasonix-gather-empty-"));
  try {
    const ghOutput = join(dir, "gh-output.txt");
    const consumedOut = join(dir, "consumed.txt");
    await execFileAsync(process.execPath, [
      scriptPath,
      "--version",
      "4.1.0",
      "--unreleased-dir",
      join(dir, "unreleased"),
      "--consumed-out",
      consumedOut,
      "--github-output",
      ghOutput,
    ]);
    assert.equal(await readFile(ghOutput, "utf8"), "has_fragments=false\n");
    assert.equal(await readFile(consumedOut, "utf8"), "");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI gathers fragments from disk and writes versioned note, updater note, and consumed list", async () => {
  const dir = await mkdtemp(join(tmpdir(), "reasonix-gather-full-"));
  const unreleased = join(dir, "release-notes/studio/unreleased");
  const { mkdir } = await import("node:fs/promises");
  await mkdir(unreleased, { recursive: true });
  try {
    await writeFile(join(unreleased, "9-beta.md"), "## 修复\n\n- 修复 B #9\n", "utf8");
    await writeFile(join(unreleased, "2-alpha.md"), "## 新增\n\n- 新增 A #2\n", "utf8");
    const out = join(dir, "versioned.md");
    const notesOut = join(dir, "release-notes.txt");
    const consumedOut = join(dir, "consumed.txt");
    const ghOutput = join(dir, "gh-output.txt");

    await execFileAsync(process.execPath, [
      scriptPath,
      "--version",
      "4.1.0",
      "--unreleased-dir",
      unreleased,
      "--out",
      out,
      "--notes-out",
      notesOut,
      "--consumed-out",
      consumedOut,
      "--github-output",
      ghOutput,
    ]);

    const versioned = await readFile(out, "utf8");
    assert.equal(await readFile(notesOut, "utf8"), versioned);
    assert.match(versioned, /## 新增\n\n- 新增 A #2\n\n## 修复\n\n- 修复 B #9\n$/);
    assert.equal(
      await readFile(consumedOut, "utf8"),
      `${unreleased.replace(/\\/g, "/")}/2-alpha.md\n${unreleased.replace(/\\/g, "/")}/9-beta.md\n`,
    );
    assert.equal(await readFile(ghOutput, "utf8"), "has_fragments=true\nfragment_count=2\n");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI refuses to overwrite an existing versioned changelog", async () => {
  const dir = await mkdtemp(join(tmpdir(), "reasonix-gather-exists-"));
  const unreleased = join(dir, "unreleased");
  const { mkdir } = await import("node:fs/promises");
  await mkdir(unreleased, { recursive: true });
  try {
    await writeFile(join(unreleased, "1.md"), "- item #1\n", "utf8");
    const existing = join(dir, "4.1.0.md");
    await writeFile(existing, "already here\n", "utf8");
    await assert.rejects(
      execFileAsync(process.execPath, [
        scriptPath,
        "--version",
        "4.1.0",
        "--unreleased-dir",
        unreleased,
        "--existing-check",
        existing,
      ]),
      /refusing to overwrite existing versioned release notes/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
