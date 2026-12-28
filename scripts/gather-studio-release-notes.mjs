#!/usr/bin/env node
// Gathers release-notes/studio/unreleased/*.md into one versioned changelog
// file and assets/release-notes.txt, preserving deterministic ordering and
// the repo's release-note structure.

import { appendFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ENGLISH_MARK = "<!-- lang:en -->";
const MAX_NOTES_BYTES = 262144;
const SEMVER_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+$/;

const ZH_GROUPS = ["新增", "变更", "修复", "移除", "升级须知"];
const EN_GROUPS = ["New", "Changed", "Fixed", "Removed", "Upgrade notes"];
const ZH_DEFAULT_GROUP = "变更";
const EN_DEFAULT_GROUP = "Changed";

const ZH_PREFIX_GROUPS = [
  [/^[-*+]\s+(?:新增|新功能)[：:]/, "新增"],
  [/^[-*+]\s+(?:改进|变更)[：:]/, "变更"],
  [/^[-*+]\s+修复[：:]/, "修复"],
  [/^[-*+]\s+移除[：:]/, "移除"],
  [/^[-*+]\s+升级须知[：:]/, "升级须知"],
];

const EN_PREFIX_GROUPS = [
  [/^[-*+]\s+(?:new|added):/i, "New"],
  [/^[-*+]\s+(?:improved|changed):/i, "Changed"],
  [/^[-*+]\s+fixed:/i, "Fixed"],
  [/^[-*+]\s+removed:/i, "Removed"],
  [/^[-*+]\s+upgrade notes:/i, "Upgrade notes"],
];

const CJK_PATTERN = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

function compareFragmentNames(a, b) {
  const numA = /^(\d+)(?:\D|$)/.exec(a);
  const numB = /^(\d+)(?:\D|$)/.exec(b);
  if (numA && numB) {
    const diff = Number(numA[1]) - Number(numB[1]);
    if (diff !== 0) return diff;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function emptySectionMap(groups) {
  return new Map(groups.map((group) => [group, []]));
}

function classifyInlineBullet(item) {
  for (const [pattern, group] of ZH_PREFIX_GROUPS) {
    if (pattern.test(item)) return { lang: "zh", group };
  }
  for (const [pattern, group] of EN_PREFIX_GROUPS) {
    if (pattern.test(item)) return { lang: "en", group };
  }
  if (CJK_PATTERN.test(item)) {
    return { lang: "zh", group: ZH_DEFAULT_GROUP };
  }
  return { lang: "en", group: EN_DEFAULT_GROUP };
}

function parseLanguageBody(text, groups, defaultGroup) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const sections = emptySectionMap(groups);
  const ungrouped = [];
  const summaryLines = [];
  let currentGroup = null;
  let currentItem = null;
  let sawHeading = false;

  const flushItem = () => {
    if (!currentItem) return;
    const item = currentItem.join("\n").trimEnd();
    if (currentGroup) {
      sections.get(currentGroup).push(item);
    } else {
      ungrouped.push(item);
    }
    currentItem = null;
  };

  for (const raw of lines) {
    const trimmed = raw.trim();
    const headingMatch = /^##\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      flushItem();
      sawHeading = true;
      const heading = headingMatch[1].trim();
      currentGroup = groups.includes(heading) ? heading : defaultGroup;
      continue;
    }

    if (/^[-*+]\s+/.test(raw)) {
      flushItem();
      currentItem = [raw.trimEnd()];
      continue;
    }

    if (currentItem) {
      if (trimmed === "") {
        flushItem();
      } else {
        currentItem.push(raw.trimEnd());
      }
      continue;
    }

    if (trimmed === "" || trimmed === "---") continue;

    if (!sawHeading) {
      summaryLines.push(trimmed);
    } else {
      currentItem = [`- ${trimmed}`];
    }
  }
  flushItem();

  const summary = summaryLines.join(" ").trim();
  return { summary, sections, ungrouped };
}

function splitBilingual(markdown) {
  const normalized = markdown.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const markIndex = lines.findIndex((line) => line.trim() === ENGLISH_MARK);
  if (markIndex < 0) {
    return { zhText: normalized, enText: "" };
  }
  let zhLines = lines.slice(0, markIndex);
  while (zhLines.length > 0 && (zhLines.at(-1).trim() === "" || zhLines.at(-1).trim() === "---")) {
    zhLines = zhLines.slice(0, -1);
  }
  return {
    zhText: zhLines.join("\n"),
    enText: lines.slice(markIndex + 1).join("\n"),
  };
}

function countItems(sections) {
  let total = 0;
  for (const items of sections.values()) total += items.length;
  return total;
}

function formatLanguageBody(summary, sections, groups) {
  const blocks = [summary];
  for (const group of groups) {
    const items = sections.get(group);
    if (!items || items.length === 0) continue;
    blocks.push(`## ${group}\n\n${items.join("\n")}`);
  }
  return blocks.join("\n\n");
}

function mergeSectionMaps(target, source) {
  for (const [group, items] of source.entries()) {
    target.get(group).push(...items);
  }
}

export function validateNotesContent(markdown, maxBytes = MAX_NOTES_BYTES) {
  if (typeof markdown !== "string" || markdown.trim() === "") {
    throw new Error("gathered release notes are empty");
  }
  const bytes = Buffer.byteLength(markdown, "utf8");
  if (bytes > maxBytes) {
    throw new Error(`release notes are ${bytes} bytes, exceeding the ${maxBytes}-byte updater limit`);
  }
  return bytes;
}

export function gatherFragments({ version, fragments }) {
  if (!SEMVER_PATTERN.test(version)) {
    throw new Error(`invalid release version: ${version}`);
  }
  const ordered = [...fragments].sort((a, b) => compareFragmentNames(a.name, b.name));
  const zhSections = emptySectionMap(ZH_GROUPS);
  const enSections = emptySectionMap(EN_GROUPS);
  const zhSummaries = [];
  const enSummaries = [];

  for (const fragment of ordered) {
    const { zhText, enText } = splitBilingual(fragment.content);
    const hasEnSection = Boolean(enText.trim());
    const zhParsed = parseLanguageBody(zhText, ZH_GROUPS, ZH_DEFAULT_GROUP);
    mergeSectionMaps(zhSections, zhParsed.sections);
    if (zhParsed.summary) zhSummaries.push(zhParsed.summary);

    for (const item of zhParsed.ungrouped) {
      if (hasEnSection) {
        zhSections.get(ZH_DEFAULT_GROUP).push(item);
      } else {
        const { lang, group } = classifyInlineBullet(item);
        (lang === "en" ? enSections : zhSections).get(group).push(item);
      }
    }

    if (hasEnSection) {
      const enParsed = parseLanguageBody(enText, EN_GROUPS, EN_DEFAULT_GROUP);
      mergeSectionMaps(enSections, enParsed.sections);
      if (enParsed.ungrouped.length > 0) {
        enSections.get(EN_DEFAULT_GROUP).push(...enParsed.ungrouped);
      }
      if (enParsed.summary) enSummaries.push(enParsed.summary);
    }
  }

  const zhCount = countItems(zhSections);
  const enCount = countItems(enSections);
  if (zhCount === 0 && enCount === 0) {
    throw new Error("unreleased fragments contain no release-note items");
  }

  const zhSummary =
    ordered.length === 1 && zhSummaries.length === 1
      ? zhSummaries[0]
      : `本版收录 ${version} 的已合并改动，共 ${zhCount || enCount} 条更新说明。`;

  const parts = [formatLanguageBody(zhSummary, zhSections, ZH_GROUPS)];

  if (enCount > 0) {
    const enSummary =
      ordered.length === 1 && enSummaries.length === 1
        ? enSummaries[0]
        : `This release includes ${enCount} merged note item(s) for ${version}.`;
    parts.push(`---\n\n${ENGLISH_MARK}\n\n${formatLanguageBody(enSummary, enSections, EN_GROUPS)}`);
  }

  const markdown = `${parts.join("\n\n")}\n`;
  validateNotesContent(markdown);
  return {
    markdown,
    consumedNames: ordered.map((fragment) => fragment.name),
  };
}

async function readFragmentFiles(unreleasedDir) {
  let entries;
  try {
    entries = await readdir(unreleasedDir, { withFileTypes: true });
  } catch (error) {
    if (error && error.code === "ENOENT") return [];
    throw error;
  }

  const names = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => entry.name)
    .sort(compareFragmentNames);

  const fragments = [];
  for (const name of names) {
    const fullPath = join(unreleasedDir, name);
    const raw = await readFile(fullPath);
    let content;
    try {
      content = utf8Decoder.decode(raw);
    } catch {
      throw new Error(`fragment is not valid UTF-8: ${name}`);
    }
    fragments.push({ name, content });
  }
  return fragments;
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    switch (arg) {
      case "--version":
        opts.version = next;
        i++;
        break;
      case "--unreleased-dir":
        opts.unreleasedDir = next;
        i++;
        break;
      case "--out":
        opts.out = next;
        i++;
        break;
      case "--notes-out":
        opts.notesOut = next;
        i++;
        break;
      case "--consumed-out":
        opts.consumedOut = next;
        i++;
        break;
      case "--github-output":
        opts.githubOutput = next;
        i++;
        break;
      case "--existing-check":
        opts.existingCheck = next;
        i++;
        break;
      default:
        throw new Error(`unknown argument: ${arg}`);
    }
  }
  if (!opts.version || !opts.unreleasedDir) {
    throw new Error(
      "usage: gather-studio-release-notes.mjs --version <X.Y.Z> --unreleased-dir <dir> [--out <file>] [--notes-out <file>] [--consumed-out <file>] [--github-output <file>] [--existing-check <file>]",
    );
  }
  return opts;
}

async function fileExists(path) {
  try {
    const info = await stat(path);
    return info.isFile();
  } catch (error) {
    if (error && error.code === "ENOENT") return false;
    throw error;
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const fragments = await readFragmentFiles(opts.unreleasedDir);
  if (fragments.length === 0) {
    if (opts.githubOutput) {
      await appendFile(opts.githubOutput, "has_fragments=false\n");
    }
    if (opts.consumedOut) {
      await writeFile(opts.consumedOut, "");
    }
    console.log("No unreleased Studio release-note fragments found.");
    return;
  }

  if (opts.existingCheck && (await fileExists(opts.existingCheck))) {
    throw new Error(`refusing to overwrite existing versioned release notes: ${opts.existingCheck}`);
  }

  const { markdown, consumedNames } = gatherFragments({
    version: opts.version,
    fragments,
  });

  if (opts.out) {
    await mkdir(resolve(opts.out, ".."), { recursive: true });
    await writeFile(opts.out, markdown, "utf8");
  }
  if (opts.notesOut) {
    await mkdir(resolve(opts.notesOut, ".."), { recursive: true });
    await writeFile(opts.notesOut, markdown, "utf8");
  }
  if (opts.consumedOut) {
    const prefix = opts.unreleasedDir.replace(/\\/g, "/").replace(/\/+$/, "");
    const relPaths = consumedNames.map((name) => posix.join(prefix, name));
    await writeFile(opts.consumedOut, `${relPaths.join("\n")}\n`, "utf8");
  }
  if (opts.githubOutput) {
    await appendFile(opts.githubOutput, "has_fragments=true\n");
    await appendFile(opts.githubOutput, `fragment_count=${consumedNames.length}\n`);
  }
  console.log(`Gathered ${consumedNames.length} fragment(s) for ${opts.version} (${Buffer.byteLength(markdown, "utf8")} bytes).`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
