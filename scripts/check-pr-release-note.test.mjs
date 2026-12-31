import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkReleaseNote, isCardPath, UNRELEASED_DIR } from "./check-pr-release-note.mjs";

const scriptPath = fileURLToPath(new URL("./check-pr-release-note.mjs", import.meta.url));
const card = "- 修复：示例 (#1)。\n- Fixed: an example (#1).\n";

test("only markdown directly inside the unreleased directory is a card", () => {
  assert.equal(isCardPath(`${UNRELEASED_DIR}/1-a.md`), true);
  assert.equal(isCardPath(`${UNRELEASED_DIR}/nested/1-a.md`), false);
  assert.equal(isCardPath(`${UNRELEASED_DIR}/1-a.txt`), false);
  assert.equal(isCardPath("release-notes/studio/4.3.1.md"), false);
});

test("a missing card fails unless the exempt label is set", () => {
  const missing = checkReleaseNote({ labels: ["release:patch"], cards: [] });
  assert.equal(missing.ok, false);
  assert.match(missing.message, /No release-note card found/);
  assert.equal(checkReleaseNote({ labels: ["no-release-note"], cards: [] }).ok, true);
});

test("a card must hold at least one item the gatherer can read", () => {
  const path = `${UNRELEASED_DIR}/1-a.md`;
  assert.equal(checkReleaseNote({ labels: [], cards: [{ path, content: card }] }).ok, true);
  const empty = checkReleaseNote({ labels: [], cards: [{ path, content: "\n" }] });
  assert.equal(empty.ok, false);
  assert.match(empty.message, /1-a\.md: .*no release-note items/);
});

test("CLI judges what the pull request changed, not what base already holds", () => {
  const repo = mkdtempSync(join(tmpdir(), "reasonix-note-gate-"));
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  const commit = (message) => {
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  const check = (base, head, labels = []) =>
    spawnSync(process.execPath, [scriptPath], {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, BASE_SHA: base, HEAD_SHA: head, PR_LABELS: JSON.stringify(labels) },
    });
  try {
    git("init", "-q");
    mkdirSync(join(repo, UNRELEASED_DIR), { recursive: true });
    writeFileSync(join(repo, UNRELEASED_DIR, "1-old.md"), card);
    const base = commit("base");

    writeFileSync(join(repo, "code.txt"), "x\n");
    const codeOnly = commit("code only");
    const refused = check(base, codeOnly);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /No release-note card found/);
    assert.equal(check(base, codeOnly, ["no-release-note"]).status, 0);

    writeFileSync(join(repo, UNRELEASED_DIR, "2-new.md"), card);
    const withCard = commit("add card");
    const accepted = check(base, withCard);
    assert.equal(accepted.status, 0, accepted.stderr);
    assert.match(accepted.stdout, /2-new\.md/);

    rmSync(join(repo, UNRELEASED_DIR, "1-old.md"));
    const deleted = commit("delete a card");
    assert.equal(check(withCard, deleted).status, 1);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
