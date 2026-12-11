---
owner: @Hamza-ali1223
backup: @SivanCola
status: active
reviewed: 2026-12-11
---

# CUA Driver 0.59.0, background drag, and recovery hints

## Purpose

Pin the embedded CUA Driver to `0.59.0`, preserve structured element snapshots under `get_window_state`, expose window-scoped background `drag` under the application grant, and project bounded driver recovery hints (`hint` and `next_call`) without replacing refusal causes or auto-executing suggested calls.

## Scope

1. Driver manifest and readiness fixtures in `internal/platform/computer/cua-driver.lock.json`, `desktop/electron/test/cua-service-fixture.js`, and `desktop/electron/test/unit.mjs`.
2. Window observation in `internal/platform/computer/snapshot.go` (`Session.observe`).
3. Background drag routing and validation in `internal/platform/computer/actions.go` (`Session.step`, `dragStep`, `validateStep`), `internal/platform/computer/session.go` (`PointerStep`), and `internal/tools/builtin/computer.go` (`computerAct`).
4. Recovery guidance projection and refusal formatting in `internal/platform/computer/effect.go`, `internal/platform/computer/driver_effect.go`, `internal/platform/computer/driver_failure.go`, and `internal/tools/builtin/computer.go` (`renderEffect`).

## Rules

| ID | Rule |
| --- | --- |
| C1 | `cua-driver.lock.json` MUST pin `version` to `0.59.0`, `tag` to `cua-driver-rs-v0.59.0`, `contract_version` to `0.9.0`, and matching SHA-256 digests for all five platform artifacts; Electron readiness test fixtures MUST match `0.59.0` and `0.9.0`. |
| C2 | `Session.observe` MUST pass `"tree_format": "elements"` on every `get_window_state` call so `0.59.0` returns structured elements instead of a markdown tree. |
| C3 | `computer_act` MUST advertise `"drag"` in its schema and keep it under the application's own approval grant (`PointerStep("drag") == false`), never under the foreground pointer prefix. |
| C4 | `dragStep` MUST resolve both `(x, y)` and `(to_x, to_y)` against the latest screenshot via `Session.point`, refuse missing coordinates, out-of-bounds points, or `ref`-mixed steps (`CodeBadStep` or `CodeNeedsScreenshot`) before calling the driver, consume the capture once for the pair, and send `scope: "window"` with `delivery_mode: "background"`. |
| C5 | `DriverAction.project` MUST carry `Hint` and `NextCall` onto `Effect`, and `renderEffect` MUST append `Effect.Guidance()`. |
| C6 | `checkDriverResult` MUST keep `hint` and `next_call` in the bounded guidance tail (`nextGuidance`) and NEVER substitute `hint` for the refusal's own `reason`; `reason` reads structured reason fields (`status.Error.Reason` / `status.Reason`) with `result.Content` text as fallback when `reason` is empty, bounded to `2048` graphemes (`1` line) via `textutil.BoundLiteral`. |
| C7 | `nextGuidance` MUST bound `hint` to `240` graphemes (`1` line) and `next_call.arguments` to `200` graphemes (`1` line) via `textutil.BoundLiteral`, sanitize `next_call.tool` via `ShownBundle`, and NEVER execute `next_call`. |

## Enforcement

1. Assert `get_window_state` sends `tree_format="elements"` during `Session.Snapshot`.
2. Exercise `drag` in `internal/platform/computer/drag_test.go` for background delivery, scaled endpoints, and single-use capture consumption.
3. Exercise pre-driver drag validation (`CodeBadStep` on missing endpoints, out-of-bounds endpoints, and `ref` mixed with coordinates), unverifiable `Effect` guidance, and `CodeDriverRefused` reason/guidance separation.
4. Verify `driver_failure_test.go` and `session_test.go` confirm grapheme-boundary truncation at `2048` graphemes and intact refusal reason precedence alongside `nextGuidance`.
4. Verify `internal/tools/builtin/computer_test.go` confirms `renderEffect` includes `Guidance()`, `PermissionArgs` keeps `drag` app-scoped, and `computerAct.Schema()` lists `"drag"`.
5. Run `desktop/electron` unit tests, `make lint`, `make check`, and `make coverage-gate` (`internal/platform/computer/**` >= `89.8%`).
