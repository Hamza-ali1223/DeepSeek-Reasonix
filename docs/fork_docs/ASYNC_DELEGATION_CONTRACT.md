---
owner: @Hamza-ali1223
backup: @SivanCola
status: active
reviewed: 2026-12-12
---

# Asynchronous delegation and parent messaging

## Purpose

1. `spawn_agents` runs as session-owned background work when the session can carry it.
2. A parent MAY guide a live child, receive interim findings, and resume a finished child without widening its authority.
3. Existing delegation profiles, synchronous skill runners, and job/evidence authorities MUST remain intact.

## Scope

1. `internal/runtime/delegation`: prepare/execute separation, `spawn_agents`, child identity, and parent messaging.
2. `internal/runtime/agent`: detached context transfer and bounded host-authored notifications.
3. `internal/tools/jobs`: child-job association, completion notification ownership, liveness, and evidence publication.
4. `internal/session/control`, `internal/frontend/serve`, and desktop Studio only for canonical identity and control projections.
5. `run_skill`, `read_only_skill`, `parallel_tasks`, and `fleet` MUST retain their own orchestration semantics.

## Rules

| ID | Rule |
| --- | --- |
| D1 | `spawn_agents` accepts an optional boolean `run_in_background`. Omitted or null selects background only when a parent session, job manager, and store can persist it; otherwise it uses the existing ephemeral foreground path and says so. `false` selects foreground collection; explicit `true` without those prerequisites is refused. |
| D2 | Fresh preparation constructs the provider, narrowed registry, plan posture, composition, options, and parent-owned ref once. Direct run and job-backed run MUST use that preparation, `BindChildComposition`, scheduler admission, terminal persistence, and exactly-once release. |
| D3 | Background execution uses the job's cancellation context from its first execution. Turn return alone MUST NOT cancel it; ending the job or its owning session MUST reach the child. Preparation and identity errors go to their owning task, while independent tasks retain their references and answers. |
| D4 | Foreground jobs run with completion notification suppressed. The spawning call collects finished answers, including the host receipts and touched paths, through the existing foreground result shape. A synthetic progression of ref, job, answer, or success cannot stand in for an unfinished child. |
| D5 | Only a queued user guidance signal, not host notices or child reports, MAY wake and promote an unfinished foreground batch. A real parent cancellation cancels children; it does not promote them. Promotion atomically chooses final reply or future notification for each child, retaining answers completed at the boundary. A foreground collector merges child evidence into its own turn. |
| D6 | Background answers use the existing durable `CompletionObserver`, `wait`, artifact, and evidence lease/commit paths. A job MUST publish terminal state exactly once. The parent turn ledger is not retained to receive a later completion. |
| D7 | Detached context carries composition, the scoped event sink, plan marker posture, response/reasoning language, and eligible task-image candidates. It never retains the parent turn cancellation or asker. Removing a job manager MUST NOT discard its owning session identity. |
| D8 | `SubagentStore` remains the authority for child identity and transcript; the job manager for lifetime and cancellation; the parent's steer inbox for accepted guidance; and the frontends for projections only. No alternate agent state store or turn-selection parser is introduced. |
| D9 | A child's `message_parent` is an extra typed registry member only on the ordinary `spawn_agents` RunSpec route, including resumes of that route. It is read-only, plan-safe, and a host-meta tool, never workspace mutation. It does not enter skill children, profiles, or another delegating tool by registry widening. |
| D10 | Child findings delivered to an active parent use the existing host-authored steer channel with bounded text (4 KiB) and delivery (10 per minute), apply only when accepted, and refund a failed admission. The existing provider/schema and audit paths receive this channel structurally. |
| D11 | `send_subagent_message` validates ref, current session, workspace, message text (16 KiB), and 30 messages per minute. It MUST NOT use natural-language child selection. Failing cases retain typed identities: unknown, outside owner, still running, settling, unavailable, malformed arguments, and rate limit. |
| D12 | Live guidance queues once as host-authored direction for the same child and is read at a tool boundary. The owner MUST equal the recorded original session for resume, while authorized descendants MAY read through lineage. Workspace ownership still applies independently. |
| D13 | Resume runs under a new job, retains the same reference, original transcript, `Kind`, `Name`, model/effort, narrowed tool posture, and explicit route scope. Its new recording tracks only this invocation; it MUST NOT silently widen tools, redirect ownership, or impersonate the person. |
| D14 | Legacy nil read-only metadata is narrowed only when canonical persisted plan-mode evidence proves it. A legacy record without that evidence remains writer-scoped by its recorded tool scope. Message tools do not become authority to bypass stored or active posture. |
| D15 | A parent conversation being destroyed stays cancelled. An interrupted record whose job is still unwinding MUST NOT restart while its original per-ref execution lock is held; state identity, live lease and terminal state must agree before a resume is admitted. |
| D16 | Background progress reuses the reserved local `reasonix.subagent.*` ToolProgress channels and namespaced parent-child identifiers, with bounded previews and one terminal status. Liveness reports only actual child activity, not the passage of time. These channels remain outside provider tool surfaces. |
| D17 | The job carrying a spawn child uses `reasonix.subagent.job.<nonce>` and records that identity at `MarkRunning`. Current child-job identity reaches the existing Studio stop control through the mirrored subagent view; absent identity retains the ordinary tool-call stop route. |
| D18 | Delegation profiles remain ceilings, invocation `RunSpec` decides behavior, grants remain unchanged, scheduling stays with `jobs` and the existing writer scheduler, and the context capsule retains declared boundaries. No per-call value belongs in a profile, and every new capability/HTTP field has a typed refusal/mirror as applicable. |
| D19 | Existing type spellings MUST remain forwards-compatible: `steer.source` uses `user|host`, `message_parent` returns typed delivery errors, and canonical names live with their producers. Unknown ref/outside owner/not-running/not-ready/rate limit remain distinguishable to model and frontend. |

## Cache impact

1. Expanding the three job-tool descriptions changes only the tools hash: `6a63bb25e421685d` to `449da00dd2fb6300`.
2. The golden adds 77 estimated prefix tokens. The system-prompt hash is unchanged.
3. An upgrade pays one cold cache prefix before warm caching resumes.

## Enforcement

1. Each new behavior test fails on an older baseline; pure setup failures are not accepted as behavioral evidence.
2. Direct tests cover owner-only resume, dual message framing, cancelled job, actual liveness, no widening on resume, and existing headless/no-job behavior.
3. Job-race cases sequentially cover foreground collection, user-guided promotion preserving a finished answer, and a child completing at promotion without an automatic duplicate turn.
4. Real `boot.Build` effects prove provider-visible mode defaults, job return identities, terminal delivery, parent-to-child guidance and restored child ceiling/scope.
5. Existing job-completion, lease, session recovery, child ownership, `profile_boundary`, and relevant frontend tests MUST remain green.
6. Run every focused test separately with fixed package/process intent: `GOFLAGS='-p=1' go test -count=1 -run '^TestName$' ./package/path`. Do not add parallel lifecycle assertions for coverage alone. No runtime improvement test should replace these semantic assertions.
7. Follow targeted portable/vet/repolint/lint gates with documented local command choices, explicit measured resource bounds where verified, and no baselines widened.
