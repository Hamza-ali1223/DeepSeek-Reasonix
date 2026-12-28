---
owner: @Hamza-ali1223
backup: @SivanCola
status: active
reviewed: 2026-12-28
---

# Live sandboxed HTML UI canvas (`render_html`)

## Purpose

Provide a model-callable `render_html` tool that renders sandboxed HTML/CSS/JS canvases in Studio with live theme sync, optional nonblocking input return over `POST /surfaces/action`, Appearance display-mode controls, and a non-Studio preview fallback.

## Scope

1. Backend packages: `internal/contract/htmlspec`, `internal/runtime/agent/render_html.go`, `internal/assembly/boot`, `internal/runtime/usecap/deferred_index.go`, `internal/session/control`, and `internal/frontend/tui/html.go`.
2. Frontend and shell files: `desktop/frontend-next/src/ui/html/`, `desktop/frontend-next/src/state/htmlCanvasPrefs.ts`, `desktop/frontend-next/src/ui/Appearance.tsx`, `desktop/frontend-next/src/ui/surface/a2ui/catalog.tsx`, and `desktop/electron/src/main.js`.
3. `surfacespec` v1 MUST remain zero-markup; raw HTML MUST NOT be added to `surfacespec` nodes.

## Rules

| ID | Rule |
| --- | --- |
| H1 | `render_html` MUST be `ReadOnly() == true`, `ReachHostControl`, and `DecisionBarrier() == true`. It MUST accept `title` (required, max 200 bytes), `html` (required UTF-8, max `262144` bytes), optional `height` (`80..1600`), `return_input`, `theme_mode` (`"auto"` or `"standalone"`), and `allow_cdn`, rejecting unknown fields with typed `html.*` errors. |
| H2 | Validation MUST run `secrets.RedactCredentials` over `title` and `html` before storing, writing, or returning results, and MUST derive a deterministic `html_id` (`html-<12-hex>`) from canonical JSON SHA-256. |
| H3 | `render_html` MUST stay hidden behind `use_capability` across role settings (preserving the byte-stable unified provider tool surface and golden baseline, matching `render_surface` and `render_chart`) and MUST NOT be registered in Observe posture (`opts.Observe != nil`). |
| H4 | When `return_input` is `false` or omitted, `render_html` MUST return immediately and MUST NOT publish an action bridge or inject `window.reasonix`. When `true`, it MUST reuse `NativeSurfacePublisher` and `POST /surfaces/action`, enforce a `16384`-byte cap, redact credentials, and return a non-fatal notice if no publisher exists. |
| H5 | Studio rendering MUST perform zero disk writes unless the user clicks Save `.html`. Non-Studio frontends (TUI, CLI, headless) MUST write a standalone `.html` preview under Reasonix's session cache/temp directory (never inside the git workspace), return the path, and show a 1-line TUI summary. |
| H6 | Studio MUST render HTML inside `<iframe sandbox="allow-scripts" referrerPolicy="no-referrer">` without `allow-same-origin`, `allow-top-navigation`, `allow-popups`, `allow-forms`, or Electron preload exposure (`nodeIntegrationInSubFrames: false`). Offline CSP MUST enforce `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'`. |
| H7 | When `allow_cdn` is `true`, cards MUST render offline until the user clicks "Load external CDN libraries" (or enables the trusted-workspace auto-allow toggle while the workspace is trusted). Approved CDN mode MAY widen only `script-src`, `style-src`, and `font-src` to `https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://unpkg.com https://esm.sh` while keeping `connect-src 'none'` and `img-src data:`. |
| H8 | The assembler MUST safely inject CSP, live `--rx-*` tokens, `ResizeObserver` auto-height (`80..1600` with `100vh` loop guard), `Escape` forwarding, and conditional `window.reasonix.sendInput` for fragments, full docs, `<head>`-less docs, and `<script>`/`<template>` containing literal `</head>`. `"auto"` injects `@layer reasonix-base`; `"standalone"` omits base defaults. |
| H9 | Parent `postMessage` handlers MUST verify `event.source === iframe.contentWindow`, exact per-render nonce, `<= 16 KiB` size, and rate limiting. Appearance MUST persist Inline (default) vs Side pane mode and trusted-workspace CDN auto-allow. `render_surface` `markdown` nodes MUST render sanitized Markdown without raw HTML execution. |

## Enforcement

1. `internal/contract/htmlspec/spec_test.go` verifies size bounds, strict JSON decoding, `theme_mode` validation, `height` clamping, credential redaction, and deterministic `html_id`.
2. `internal/runtime/agent/render_html_test.go` and `internal/session/control/html_actions_test.go` verify input bridge gating, 16 KiB payload cap, redaction, and Studio zero-disk-write vs non-Studio temp-dir fallback.
3. `internal/assembly/boot/effect_render_html_test.go` and `internal/frontend/tui/html_test.go` verify Minimal vs Full Delivery capability exposure and TUI 1-line summary rendering.
4. `desktop/frontend-next/src/ui/html/*.test.ts(x)` and `desktop/frontend-next/src/ui/surface/a2ui/catalog.test.tsx` verify HTML assembly, sandbox/CSP/CDN consent, `postMessage` security, resize/fullscreen/theme sync, Appearance persistence, and sanitized `render_surface` Markdown.
