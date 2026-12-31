#!/usr/bin/env node
// Requires a pull request to add or update a usable release-note card, or to
// carry the label that says it needs none.

import { execFileSync } from "node:child_process";
import { posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gatherFragments } from "./gather-studio-release-notes.mjs";

export const EXEMPT_LABEL = "no-release-note";
export const UNRELEASED_DIR = "release-notes/studio/unreleased";

// The gatherer reads only .md files directly inside the directory.
export function isCardPath(path) {
  return posix.dirname(path) === UNRELEASED_DIR && path.endsWith(".md");
}

export function checkReleaseNote({ labels, cards }) {
  if (labels.includes(EXEMPT_LABEL)) {
    return { ok: true, message: `Label ${EXEMPT_LABEL} is set; no card is required.` };
  }
  if (cards.length === 0) {
    return {
      ok: false,
      message: `No release-note card found. Add ${UNRELEASED_DIR}/<number>-<topic>.md, or apply the ${EXEMPT_LABEL} label.`,
    };
  }
  for (const card of cards) {
    try {
      gatherFragments({
        version: "0.0.0",
        fragments: [{ name: posix.basename(card.path), content: card.content }],
      });
    } catch (error) {
      return { ok: false, message: `${card.path}: ${error.message}` };
    }
  }
  return { ok: true, message: `Release-note card(s): ${cards.map((card) => card.path).join(", ")}` };
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function readCards(base, head) {
  const changed = git([
    "diff",
    "--name-only",
    "-z",
    "--no-renames",
    "--diff-filter=AM",
    `${base}...${head}`,
    "--",
    UNRELEASED_DIR,
  ]);
  return changed
    .split("\0")
    .filter(isCardPath)
    .map((path) => ({ path, content: git(["show", `${head}:${path}`]) }));
}

function main() {
  const { BASE_SHA, HEAD_SHA, PR_LABELS } = process.env;
  if (!BASE_SHA || !HEAD_SHA || !PR_LABELS) {
    throw new Error("BASE_SHA, HEAD_SHA and PR_LABELS (a JSON array of label names) are required");
  }
  const { ok, message } = checkReleaseNote({
    labels: JSON.parse(PR_LABELS),
    cards: readCards(BASE_SHA, HEAD_SHA),
  });
  if (!ok) throw new Error(message);
  console.log(message);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
