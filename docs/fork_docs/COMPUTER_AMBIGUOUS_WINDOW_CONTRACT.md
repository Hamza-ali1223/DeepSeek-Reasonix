---
owner: @Hamza-ali1223
backup: @SivanCola
status: active
reviewed: 2026-12-06
---

# Ambiguous computer window targeting

## Purpose

Refuse computer-use reads and actions aimed at a multi-window application without an explicit window id, naming the candidate windows in the refusal so the caller can re-target without guessing or an extra listing round trip.

## Scope

1. This contract governs window resolution in `internal/platform/computer` (`exactWindow`, `Failure`, and `CodeAmbiguousWindow`) for `Snapshot`, `Screenshot`, and `Act`.
2. Zero-window applications and unknown explicit window ids remain `computer.no_window`.

## Rules

| ID | Rule |
| --- | --- |
| W1 | When a call omits `window` (or passes `0`) and the target application has two or more windows, the host MUST refuse the call before sending any read or action to the CUA driver. |
| W2 | The refusal MUST carry failure code `computer.ambiguous_window_target` (`CodeAmbiguousWindow`) and populate `Failure.Candidates` with a copy of the application's windows. |
| W3 | `Failure.Error()` MUST list each candidate's window id, bounded and escaped title (or `"(untitled)"` when empty), and dimensions, capped at 10 candidates with a `"; and N more"` summary when more exist. |
| W4 | When a call supplies a valid explicit `window` id belonging to the application, the host MUST target that exact window without raising an ambiguity refusal. |
| W5 | When the application has zero windows or the supplied `window` id does not belong to it, the host MUST refuse with `computer.no_window` (`CodeNoWindow`). |

## Enforcement

1. Call `Snapshot`, `Screenshot`, and `Act` against a two-window application with no `window` id; assert `CodeAmbiguousWindow`, non-empty `Candidates`, candidate ids/titles in `Error()`, and zero driver action calls.
2. Call `Snapshot`, `Screenshot`, and `Act` with an explicit `window` id on the same two-window application; assert the named window is targeted cleanly.
3. Verify zero windows and an unknown `window` id return `CodeNoWindow`.
4. Verify >10 candidates cap rendered entries at 10 with `"; and N more"`, untitled windows render `"(untitled)"`, and control characters in titles are escaped.
5. Run `make coverage-gate` to confirm `internal/platform/computer/**` stays at or above its coverage floor.
