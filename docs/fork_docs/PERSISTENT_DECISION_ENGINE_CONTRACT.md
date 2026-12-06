---
owner: @Hamza-ali1223
backup: @SivanCola
status: active
reviewed: 2026-12-06
---

# Persistent decision engine and checked report delivery

## Purpose

Provide deterministic numeric option comparisons backed by immutable workspace-scoped SQLite snapshots, structured answer checking, linked evidence updates, and checked plain-text report delivery over both capability invocation and HTTP without additional model inference.

## Scope

1. This contract governs `internal/state/decisionstore`, `internal/tools/decision`, `internal/assembly/boot` (`decision_tools.go`), `internal/session/control` (`decision_report.go`), `internal/frontend/serve` (`decision_report.go`), `desktop/frontend-next/vite.config.ts`, and `decision.*` refusal keys in Studio i18n.
2. Stateless constructors (`decision.New`, `decision.NewRuntime`) support isolated experiments; production sessions assembled by `boot.Build` wire workspace-scoped persistent storage under session storage.

## Rules

| ID | Rule |
| --- | --- |
| D1 | Comparisons MUST evaluate caller-supplied numeric evidence, constraints, and preference directions using exact rational arithmetic, mark expired/conflicting/superseded evidence explicitly, and return a conditional Pareto frontier with `advisory: true` and `recommended_option: null`. |
| D2 | Persistent snapshots MUST be stored under `<sessionDir>/decisions/<sha256(clean(root))>/snapshots.sqlite` with a 7-day TTL, a 256-entry capacity ceiling, SHA-256 payload digest and record checksum verification on every read, and typed sentinel errors (`decisionstore.Err*`). |
| D3 | Production capability wiring MUST expose `decision_compare`, `decision_check`, `decision_update`, and `decision_deliver` through `use_capability` while respecting `cfg.Tools.Enabled` and leaving the provider's top-level `req.Tools` prefix unchanged. |
| D4 | `decision_update` MUST load an existing snapshot within the same workspace scope, validate the evidence delta, and save a new immutable version linked via `parent_snapshot_id` rather than mutating prior snapshots. |
| D5 | `decision_deliver` and `POST /decision/deliver` (via `Controller.DeliverDecision`) MUST revalidate `candidate_json` against the saved snapshot without model or network calls, replace invalid or mismatched answers with `computed_fallback`, and render a deterministic plain-text report without leaking unverified candidate prose. |
| D6 | HTTP delivery MUST require operator/launch authentication, enforce the 256 KiB request and report size bounds, set `Cache-Control: no-store`, fail closed when disabled/closed/draining, and preserve producer-classified `decision.*` refusal codes translated in Studio i18n. |

## Enforcement

1. `internal/state/decisionstore/store_test.go` verifies SQLite persistence across restarts, TTL expiry, 256-entry capacity eviction, parent versioning, and checksum tampering detection.
2. `internal/tools/decision/*_test.go` verifies exact rational arithmetic, schema/strict-JSON validation, answer checking, fallback delivery, deterministic report rendering, and producer failure classification (`ReportFailure`).
3. `internal/assembly/boot/decision_*_test.go` verifies `cfg.Tools.Enabled` filtering, workspace isolation, invariant provider tool prefix, and end-to-end compare/check/update/deliver calls through `boot.Build`.
4. `internal/session/control/decision_report_test.go`, `internal/frontend/serve/decision_report*_test.go`, `TestEveryRefusalCodeIsTranslated`, and Vitest i18n tests verify controller admission, launch-token gating, HTTP status/code parity, zero extra inference, and Chinese/English refusal translations.
