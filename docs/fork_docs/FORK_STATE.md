---
owner: @Hamza-ali1223
backup: @SivanCola
status: active
reviewed: 2026-12-23
---

# Fork state

## Purpose

What this fork is like today: what it ships, what does not work on it, what work is open, and the commands that answer
whether `studio` is healthy. Change this file in the pull that changes one of those answers.

## 1. What ships

Releases are opt-in (`.github/workflows/fork-auto-release.yml`): merges with `release:patch`, `release:minor`, or
`release:major` (or manual dispatch) tag `fork-v<MAJOR>.<MINOR>.<PATCH>` and publish latest. Unlabelled merges hold.

| Artifact | Contents |
| --- | --- |
| `reasonix-windows-*.zip`, `reasonix-linux-*.tar.gz` | CLI for Windows and Linux amd64/arm64: the executable plus `frontend-next/dist/`, the page `reasonix serve` looks for beside it |
| `ReasonixStudio-windows-amd64-installer.exe`, `ReasonixStudio-windows-amd64.zip` | Studio for Windows, NSIS installer and portable ZIP |
| `ReasonixStudio-linux-*` | Studio Debian, RPM and AppImage packages for amd64/arm64 |
| `SHA256SUMS` | Digests over the published CLI archives and Studio packages |

1. The in-app updater supports only Windows amd64 NSIS installs and Linux amd64 `reasonix-studio` Debian installs.
   These packages are signed with the fork's dedicated Minisign key. RPM, AppImage, ZIP, other architectures and
   macOS remain manual; see `STUDIO_UPDATE_CONTRACT.md`.
2. CLI archives remain unsigned (`.github/workflows/fork-release.yml`).
3. Existing installations need one manual install of an updater-enabled fork release before signed updates work.
4. Releases are opt-in: merges without a release label (or with `release:ships-with-next-release`) hold for the next
   release; `release:patch`, `release:minor`, and `release:major` on the merged pull cut that version step.

## 2. Known broken

The Studio updater reads the fork catalog. `reasonix upgrade`, remote CLI provisioning and the CLI install hint read the
fork's `fork-v*` releases on GitHub. Feedback still goes to upstream.

| Symptom | Cause | Source |
| --- | --- | --- |
| `/feedback` names upstream's repository as the public venue, and reports go to upstream's server | not ported (#8) | `internal/session/control/feedback_command.go:30`, `internal/platform/feedback/service.go` |
| `reasonix upgrade` on macOS finds no download | the fork publishes no macOS CLI | `.github/workflows/fork-release.yml` |

The Studio updater implementation is governed by `STUDIO_UPDATE_CONTRACT.md`; its release catalog, signatures,
rollback entries, notes and install eligibility must stay aligned.

## 3. Open work

| Kind | Items |
| --- | --- |
| Upstream ports | #8, in-app feedback endpoints; the other port issues (#7, #9 to #18) are closed |
| Porting hazard | Some upstream commits are already on `studio` under another hash; check the file and the symbol before porting |

## 4. How to check

```bash
gh run list --branch studio --limit 5
go test ./...
go run ./tools/repolint -changed
gh release list --limit 3
```

1. A red job on Linux or macOS is a real defect, not a platform quirk: the source is one codebase.
2. A green Windows job may mean the test skipped, because the OS jail tests skip there.
3. Merging into `studio` does not re-run an open pull request's checks; close and reopen it to pick up the new base.

## 5. Update trigger

Refresh this file when an artifact changes, a known-broken row is fixed or a new one appears, an open issue closes, or a
command in section 4 stops being the one that answers.
