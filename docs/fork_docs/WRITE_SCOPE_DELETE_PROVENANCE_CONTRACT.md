---
owner: @Hamza-ali1223
backup: @SivanCola
status: active
reviewed: 2026-12-06
---

# Write-card folder provenance and recursive delete scope

## Purpose

Separate folders recorded from a file-write approval card from folders explicitly configured for shell deletes, so answering a write card never exempts recursive deletes inside that folder.

## Scope

1. This contract governs provenance persistence in `<Reasonix home>/project-grants.json`, config root resolution, controller workspace-root operations, and `bash` recursive-delete classification.
2. Protected paths (filesystem roots, home directories, workspace ancestors, Reasonix storage, credential directories, and granted roots themselves) keep their existing unconditional refusal rules.

## Rules

| ID | Rule |
| --- | --- |
| P1 | Recording a folder from a write-scope approval card MUST store its provenance in `project-grants.json` rather than inferring provenance from the path. |
| P2 | A folder recorded from a write card MUST pass the same extra-root vetting as other granted folders and MUST remain writable by file tools and listed in workspace extra roots so the user can inspect or remove it. |
| P3 | A recursive shell delete strictly inside a folder granted only by a write card MUST classify as outside delete scope and raise the `delete_scope` approval card. |
| P4 | A recursive shell delete targeting the write-card folder itself or an ancestor MUST remain protected and refused unasked. |
| P5 | A folder explicitly configured in `[sandbox] allow_write` or added explicitly through `AddWorkspaceRoot` MUST continue to allow recursive deletes strictly inside it without raising the delete card. |
| P6 | Recording a folder from a write card MUST NOT downgrade an existing explicit `AllowWrite` grant, and an explicit `AddWorkspaceRoot` call for a write-card folder MUST upgrade it out of write-card-only provenance. |
| P7 | Removing a granted folder via `RemoveWorkspaceRoot` MUST clear both explicit and write-card provenance records for that folder. |

## Enforcement

1. Record a folder via a persisted write-scope card answer, rebuild through `boot.Build`, run a recursive delete strictly inside that folder, and assert the `delete_scope` card is asked.
2. Run a recursive delete strictly inside a folder configured in `[sandbox] allow_write` and assert no delete card is asked.
3. Run a recursive delete targeting a write-card folder itself and assert it stays refused as protected.
4. Verify `WorkspaceRoots`, `AddWorkspaceRoot` upgrade, and `RemoveWorkspaceRoot` cleanup on write-card-recorded folders.
