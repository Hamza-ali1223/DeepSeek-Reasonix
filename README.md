<p align="center">
  <img src="docs/logo-orbital-lens.svg" alt="Reasonix orbital lens logo" width="140"/>
</p>

<h1 align="center">Reasonix</h1>

> [!NOTE]
> **This is a community-maintained fork of Reasonix.** Upstream
> ([esengine/DeepSeek-Reasonix](https://github.com/esengine/DeepSeek-Reasonix))
> stopped maintenance on 2026-11-12 with v2.61.0, so this fork carries the project
> forward for personal and community use.
>
> Prebuilt releases cover Windows and Linux; macOS builds come from source. See
> [This fork](#this-fork) and [What this fork adds](#what-this-fork-adds) below.

<p align="center">
  <strong>English</strong>
  &nbsp;·&nbsp;
  <a href="./README.zh-CN.md">简体中文</a>
  &nbsp;·&nbsp;
  <a href="./docs/GUIDE.md">Guide</a>
  &nbsp;·&nbsp;
  <a href="./docs/ACP.md">ACP</a>
  &nbsp;·&nbsp;
  <a href="./docs/EXTENSIONS.md">Extensions</a>
  &nbsp;·&nbsp;
  <a href="./docs/SPEC.md">Spec</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/Hamza-ali1223/DeepSeek-Reasonix/releases">Releases</a>
</p>

<p align="center">
  <a href="https://github.com/Hamza-ali1223/DeepSeek-Reasonix/releases"><img src="https://img.shields.io/github/v/release/Hamza-ali1223/DeepSeek-Reasonix.svg?filter=fork-v*&include_prereleases&style=flat-square&color=8250df&labelColor=161b22&label=fork%20release" alt="Reasonix fork release"/></a>
  <a href="https://github.com/Hamza-ali1223/DeepSeek-Reasonix/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Hamza-ali1223/DeepSeek-Reasonix/ci.yml?style=flat-square&label=ci&labelColor=161b22&logo=githubactions&logoColor=white" alt="CI"/></a>
  <a href="./LICENSE"><img src="https://img.shields.io/github/license/Hamza-ali1223/DeepSeek-Reasonix.svg?style=flat-square&color=8b949e&labelColor=161b22" alt="license"/></a>
  <a href="https://github.com/Hamza-ali1223/DeepSeek-Reasonix/releases"><img src="https://img.shields.io/github/downloads/Hamza-ali1223/DeepSeek-Reasonix/total.svg?style=flat-square&color=3fb950&labelColor=161b22&label=downloads" alt="downloads"/></a>
  <a href="https://github.com/Hamza-ali1223/DeepSeek-Reasonix/stargazers"><img src="https://img.shields.io/github/stars/Hamza-ali1223/DeepSeek-Reasonix.svg?style=flat-square&color=dbab09&labelColor=161b22&logo=github&logoColor=white" alt="GitHub stars"/></a>
  <a href="https://github.com/Hamza-ali1223/DeepSeek-Reasonix/graphs/contributors"><img src="https://img.shields.io/github/contributors/Hamza-ali1223/DeepSeek-Reasonix.svg?style=flat-square&color=bc8cff&labelColor=161b22&logo=github&logoColor=white" alt="contributors"/></a>
</p>

<br/>

<p align="center"><strong>Open source · MIT · runs on your computer, model of your choice</strong></p>
<h3 align="center">An open-source coding agent for your terminal, desktop, browser and editor.</h3>
<p align="center">It reads your project, edits files and runs commands and tests. Have it ask before each step, or work on its own within limits you set. Files its edit tools changed can be rewound. New here? Start with the Studio desktop app.</p>
<p align="center">Maintained by <a href="https://github.com/Hamza-ali1223"><strong>@Hamza-ali1223</strong></a> · originally created by <strong>Huahui Yu</strong>.</p>

<br/>

## What it is

Reasonix is an open-source AI coding assistant. The program runs on your computer; the AI model is a service you configure, which receives what it reads. You describe a task in plain language; it reads code, edits files and runs commands and tests inside the project folder you choose, and shows you each step.

You pick the model: a DeepSeek preset is built in, any OpenAI-compatible service is one config entry, and you pay the model provider directly.

## This fork

This repository is a continuation of Reasonix, maintained by
[@Hamza-ali1223](https://github.com/Hamza-ali1223) for personal use and for anyone in
the community who still wants the project.

Upstream was discontinued abruptly by its author on 2026-11-12 after v2.61.0; its
issues are no longer triaged and no further upstream releases will be made.

- **Built on upstream's code.** Changes here are fixes and additions on top of it
  rather than a rewrite, so the guides and docs still describe what you run.
  [What this fork adds](#what-this-fork-adds) lists them.
- **Windows and Linux builds ship today.** Each
  [`fork-v*` release](https://github.com/Hamza-ali1223/DeepSeek-Reasonix/releases)
  carries the CLI and Studio for both, with `SHA256SUMS`. See [Install](#install)
  for the packages.
- **Releases are opt-in by label.** Pull requests merged without a release label
  cut no release of their own — they accumulate and ship in the next release's
  changelog. Add `release:patch`, `release:minor`, or `release:major` before
  merging when you want that merge to cut a release.
- **macOS comes from source.** There are no prebuilt fork packages for it yet. Build
  it with the steps under [Build from source](#build-from-source); the same code
  produces Studio there too.
- **Versioning is separate.** Fork releases are `fork-vX.Y.Z`, never upstream's
  `studio-v*`, so the two cannot be confused. They continue the 2.x code under their
  own numbers, so `fork-v4.3.2` is newer than upstream's v2.61.0.
- **This fork maintains the 2.x line only.** Reasonix 1.x is discontinued upstream
  and is not maintained here either. See [Versions](#versions), and the
  [1.x maintenance contract](./docs/fork_docs/V1_MAINTENANCE_CONTRACT.md) before
  restoring 1.x support here.
- **Issues and pull requests are welcome,** though there is no promised response time.

Reasonix is MIT-licensed, and this fork keeps that licence.

## What this fork adds

The main work that has landed here since upstream stopped, up to `fork-v4.3.2`. The
[releases page](https://github.com/Hamza-ali1223/DeepSeek-Reasonix/releases) has the
changes in each version.

### Planning and delegation

- **Agent + Planner.** One model researches and writes the plan, another carries it
  out. You choose both, set the research budget, and can switch to Agent once you
  approve. In Agent mode the planner can also be asked for advice.
- **Background subagents.** Subagents keep working across turns. You can send one
  guidance while it runs, it can report back early, and a finished one can be resumed.
- **Plans that hold.** An approved plan's limits survive a restart, and checklist steps
  keep a stable identity across edits and replays.

### Studio

- **Pictures in the chat.** Mermaid diagrams and animated SVG render in the reply, with
  zoom, pan and full screen.
- **Live HTML canvas.** The agent can draw an interactive page in a sandbox, shown
  inline or in the side pane.
- **A tidier Workbench.** The Explorer shows Changes, History and Files as tabs, and
  changed files share the file menu. You can quote a selection from an Office preview.
- **A look of its own.** The orbital lens shows what the agent is doing, and the context
  reading is a bar with 17 designs to choose from.

### Speed and long chats

- **Smoother to use.** Typing, streaming, long code blocks and the Workbench toggle do
  less redrawing.
- **Lighter underneath.** Saving a long chat, counting tokens and sending live updates
  repeat less work.
- **Better memory.** After a long chat is summarized, the agent still knows which checks
  were failing. Resuming an old, large session offers to compact it first.

### Safety and control

- **Ask, not refuse.** A write or recursive delete outside the workspace brings up an
  approval card. Approving writes to a folder does not approve deleting it.
- **Careful computer use.** When several windows match, the agent gets a list to choose
  from instead of guessing. It can also drag in the background.

### Models, tools and mods

- **Claude prompt caching.** Cache points sit on content that lasts, and the cache
  lifetime is a setting.
- **Tool delivery.** Start a chat with a minimal tool set that loads more on demand, or
  with the full set. The choice stays with that chat.
- **Decision comparison.** The agent can compare options from sourced numbers, save the
  comparison, and check its answer against it.
- **Claude Code mods.** Studio can run them. This is off by default, because a mod runs
  with full trust and outside the sandbox.

### Terminal

- **1.x commands are back.** The terminal covers the 1.x command set, including adding an
  MCP server from `/mcp`.
- **Export and upgrade.** `/export` saves Markdown or JSON, and `reasonix upgrade` reads
  this fork's releases.

### Releases

- **Signed Studio updates.** Studio updates from this fork's releases, shows their notes,
  and can go back to an earlier version.
- **Windows CLI with the web page inside.** The download is a zip, so the browser
  interface works without a separate build.

## What you get

- **Read, edit, run.** It reads code, edits files and runs tests and commands, all inside your project folder.
- **Permission levels.** Have it ask every time, or let everyday actions run on their own; your forbid rules always hold. To see the approach first, use plan mode: it starts work only once you approve.
- **Rewind.** A file is saved before it changes, so you can rewind by conversation turn without touching your git history. Only files its edit tools changed are covered, not what a shell command did.

## 30-second start

Download, add a model key, open a project. New here? Start with the Studio desktop app.

1. Download and install the desktop app, Reasonix Studio, from the [fork releases page](https://github.com/Hamza-ali1223/DeepSeek-Reasonix/releases).
2. Open it and enter your model provider and key when asked.
3. Open your project folder and write what you want, for example "add retry on failure to the http client".
4. At the level you chose, it stops and asks before anything that needs your say-so. Allow it to continue, or refuse.

Prefer a terminal? Download the `reasonix` command-line tool, run `reasonix setup` to pick a model, then run `reasonix`. See [Install](#install) and [Quick start](#quick-start).

## Four ways to use it

- **Desktop app (Studio).** A graphical app; the best place to start.
- **Terminal.** A full-screen text interface; `reasonix run "task"` also works in scripts.
- **Browser.** `reasonix web` opens a web interface on your own machine.
- **Editor.** Install the extension in VS Code; other editors that support ACP (Agent Client Protocol, a common way for an editor to connect to an AI assistant) can connect to `reasonix acp`.

All four are the same program underneath. What follows is for advanced users and contributors.

## Use it from DeepSeek Harness

DeepSeek Harness (`dsh`) can hand a task to Reasonix as a subagent over ACP. This repository publishes a plugin index for it:

1. Run `reasonix setup` on the machine that runs `dsh`. In the DSH Web UI turn on Custom plugin markets (Plugins, More) and add this index in the Discover tab: `https://raw.githubusercontent.com/Hamza-ali1223/DeepSeek-Reasonix/studio/integrations/dsh-plugin/market-index.json`
2. Install "Reasonix subagent" from it.
3. Open the plugin's page and turn its switch on. While it is off the model has no `reasonix` tool and may run `reasonix -p` in its own shell, which looks like a delegation and is not one.

Setup details, the permission policy and limits are in [Using Reasonix from DeepSeek Harness](./docs/DSH.md).

## Versions

Upstream had two lines, 1.x and 2.x, and stopped both. This fork continues 2.x.

| Line | Branch | Status | Get it |
| --- | --- | --- | --- |
| **Reasonix 2.x** | `studio` (this branch) | Maintained by this fork | [Fork releases](https://github.com/Hamza-ali1223/DeepSeek-Reasonix/releases) |
| **Reasonix 1.x** | [`main-v2`](https://github.com/esengine/DeepSeek-Reasonix/tree/main-v2) in upstream's archive | Discontinued; the last release is 1.39.11, from 2026-11-02 | [See below](#reasonix-1x-discontinued) |

- **New here?** Use this fork's 2.x releases. They are the only builds of Reasonix
  this project still fixes.
- **Still on 1.x?** It gets no more fixes, including security fixes. Plan to move to 2.x.
- **Installed from npm or Homebrew?** Both stay on upstream's final 2.61.0. This fork
  does not publish there, so install a fork release to get its changes.

[Moving from 1.x to 2.x](./docs/MIGRATING.md) covers what the two lines share, and how
to run both on one machine without losing sessions.

## Features

Technical highlights for advanced users.

- **Config-driven.** Providers, the agent, enabled tools, and plugins are all
  declared in `reasonix.toml`. No hardcoded models.
- **Multi-model & composable.** DeepSeek ships as a preset; any
  OpenAI-compatible endpoint is a config entry, not new code. Optionally run
  two models together (executor + planner) in separate, cache-stable sessions.
- **Plugin-driven.** MCP servers contribute tools, prompts, and resources;
  Extension Protocol v1 sidecars can also intercept runtime events, contribute
  Providers and structured UI, and ship versioned plugin packages.
- **Cache-aware context maintenance.** Startup injects a small stable environment
  summary, stale tool output is snipped/pruned before summary compaction, and the
  built-in tool schema contract is documented for regression review.
- **Zero-friction distribution.** `CGO_ENABLED=0` single binary; cross-compile
  to six targets with one command. The result is a fully self-contained static
  binary. The browser interface also needs the `frontend-next/dist` folder that
  fork releases ship beside it.

## Install

This branch is **Reasonix 2.x**. Its desktop app is Reasonix Studio; the CLI,
Studio, and editor integrations all run the same local Reasonix engine.

### Reasonix Studio (2.x)

Download the package for your platform from the latest
[fork release](https://github.com/Hamza-ali1223/DeepSeek-Reasonix/releases)
(tagged `fork-v*`):

> [!NOTE]
> **No macOS packages in this fork.** macOS builds from source
> ([below](#build-from-source)); the table lists what the same code produces.

| Platform | Package | Architecture |
| --- | --- | --- |
| macOS | Build from source | Apple Silicon (`arm64`) / Intel (`amd64`) |
| Windows | Installer `-installer.exe` or portable `.zip` | x64 |
| Linux | `.deb`, `.rpm` or `.AppImage` | x64 (`amd64`) / ARM64 (`arm64`, aarch64) |

Fork packages are not code-signed and ship with `SHA256SUMS`. Studio can install
updates itself from the Windows installer and the `amd64` `.deb`, and checks this
fork's signature first. Update any other package by hand. A build older than
`fork-v4.1.0` needs one manual install before updates work.

A fork release carries the 2.x `reasonix` CLI for `windows|linux × amd64|arm64`.

### Reasonix 1.x (discontinued)

1.x gets no more fixes, so install it only if you still depend on it. The last
version is 1.39.11:

```sh
npm i -g reasonix@legacy-v1        # any OS; the last 1.x CLI
```

Without `@legacy-v1`, npm installs upstream's final 2.x CLI instead. The last 1.x
[CLI](https://github.com/esengine/DeepSeek-Reasonix/releases/tag/v1.39.11) and [desktop app](https://github.com/esengine/DeepSeek-Reasonix/releases/tag/desktop-v1.39.11)
are also in upstream's archived releases.

### VS Code extension

The extension does not bundle the CLI; it starts your local `reasonix acp`
backend and adds native chat, editor context, tool-call approvals, model
selection, and workspace sessions. Install the `reasonix` CLI first.

It is a separate project that this fork does not maintain. It was written for the
1.x CLI, and its guide asks for Reasonix 1.0 or newer.

- **VS Code:** [install from Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=SivanLiu.reasonix-agent)
- **VSCodium / Eclipse Theia:** [install from Open VSX Registry](https://open-vsx.org/extension/SivanLiu/reasonix-agent)
- **Extension ID:** `SivanLiu.reasonix-agent` · [source and usage guide](https://github.com/SivanCola/reasonix-vscode)

### Build from source

Clone the repository; `studio` is the branch to build:

```sh
git clone https://github.com/Hamza-ali1223/DeepSeek-Reasonix.git
cd DeepSeek-Reasonix
git switch studio
```

#### CLI

The CLI build requires **Go 1.26+**. The module pins a `toolchain` directive;
keep `GOTOOLCHAIN=auto` so Go downloads the pinned toolchain, or install it.

```sh
make build      # -> bin/reasonix(.exe)
make cross      # -> dist/ (darwin|linux|windows × amd64|arm64)
```

#### Studio

Studio additionally requires **Node 24+ and pnpm 10**
(`npm install -g pnpm@10`) for the frontend.

```sh
make studio     # builds Studio and opens it
```

See the [Studio build guide](desktop/README.md#prerequisites) for working on Studio.

## Quick start

### Reasonix Studio

Install and launch Studio, then connect a provider and model in the app. No CLI
setup is needed.

### CLI / TUI

```sh
reasonix setup                      # configure a provider and model
reasonix                            # start an interactive session
reasonix run "implement the TODOs in main.go"
```

In an interactive session, run `/init` when you want Reasonix to create project
instructions.

For advanced CLI usage and configuration, see the **[CLI reference](./docs/CLI.md)**,
**[Guide](./docs/GUIDE.md)**, and
**[configuration paths](./docs/CONFIG_PATHS.md)**.

## Documentation

- **Getting started:** [Guide](./docs/GUIDE.md) · [CLI reference](./docs/CLI.md) ·
  [Configuration paths](./docs/CONFIG_PATHS.md) · [ACP editor integration](./docs/ACP.md) ·
  [Use from DeepSeek Harness](./docs/DSH.md)
- **Features & troubleshooting:** [Subagent profiles](./docs/SUBAGENT_PROFILES.md) ·
  [Context Engine v2](./docs/SESSION_MEMORY_RETRIEVAL.md) ·
  [Capability diagnostics](./docs/CAPABILITY_DIAGNOSTICS.md) ·
  [Recovery and updates](./docs/RECOVERY.md) ·
  [Checkpoints & rewind](./docs/CHECKPOINTS.md)
- **Agent presets:** [Session Agent compositions](./docs/AGENT_COMPOSITIONS.md)
- **Engineering & migration:** [Spec](./docs/SPEC.md) ·
  [Task contracts & pause policy](./docs/TASK_CONTRACT.md) ·
  [Tool contract](./docs/TOOL_CONTRACT.md) · [Moving from 1.x to 2.x](./docs/MIGRATING.md)
- **Extension development:** [Skills](./docs/SKILLS.md) · [Extensions](./docs/EXTENSIONS.md) ·
  [Plugin packages and Manifest v1](./docs/PLUGIN_PACKAGES.md) ·
  [Extension Protocol](./docs/EXTENSION_PROTOCOL.md) ·
  [Go SDK and starter](./sdk/go/README.md)

## Star History

<a href="https://www.star-history.com/?repos=Hamza-ali1223%2FDeepSeek-Reasonix&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=Hamza-ali1223/DeepSeek-Reasonix&type=Date&theme=dark" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=Hamza-ali1223/DeepSeek-Reasonix&type=Date" />
   <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=Hamza-ali1223/DeepSeek-Reasonix&type=Date" />
 </picture>
</a>

<br/>

## Acknowledgments

A small list of folks whose work has shaped Reasonix the most — the current top
20 contributors by commit count, as of the final upstream release.

**These are the original upstream contributors:** everyone who built Reasonix
before maintenance stopped.

The contributor grid at the end of this section covers the repository as a
whole — the same people, plus anyone who has landed work here since. The full
contributor graph is on
[GitHub](https://github.com/esengine/DeepSeek-Reasonix/graphs/contributors?all=1).

<!-- reasonix-top-contributors:start -->
| Contributor | Contributor | Contributor | Contributor |
| --- | --- | --- | --- |
| [**SivanCola**](https://github.com/SivanCola) | [**KHG420**](https://github.com/KHG420) | [**ttmouse**](https://github.com/ttmouse) | [**chuiwenwei**](https://github.com/chuiwenwei) |
| [**lifu963**](https://github.com/lifu963) | [**XTLine**](https://github.com/XTLine) | [**HUQIANTAO**](https://github.com/HUQIANTAO) | [**xxoingr**](https://github.com/xxoingr) |
| [**Harbor404**](https://github.com/Harbor404) | [**GTC2080**](https://github.com/GTC2080) | [**mchenziyi**](https://github.com/mchenziyi) | [**Li-Charles-One**](https://github.com/Li-Charles-One) |
| [**light-front-theory**](https://github.com/light-front-theory) | [**imcreazy**](https://github.com/imcreazy) | [**eghrhegpe**](https://github.com/eghrhegpe) | [**noreply**](https://github.com/noreply) |
| [**par73e**](https://github.com/par73e) | [**Bernardxu123**](https://github.com/Bernardxu123) | [**lancy69**](https://github.com/lancy69) | [**Guan0923**](https://github.com/Guan0923) |
<!-- reasonix-top-contributors:end -->

Special thanks to [**Bernardxu123**](https://github.com/Bernardxu123) for designing the original project logo and intro video.

**Work on this fork also builds on others:**

- [**FuchaZ**](https://github.com/FuchaZ): fixes and speedups ported here.
- [**lancy69**](https://github.com/lancy69): the Mermaid rendering.
- [**maqsoodmaka0-dotcom**](https://github.com/maqsoodmaka0-dotcom): the Explorer tabs
  and the context bar.

<p align="center">
  <a href="https://github.com/Hamza-ali1223/DeepSeek-Reasonix/graphs/contributors">
    <img src="https://contrib.rocks/image?repo=Hamza-ali1223/DeepSeek-Reasonix&max=100&columns=12" alt="Contributors to Hamza-ali1223/DeepSeek-Reasonix, upstream history included" width="860"/>
  </a>
</p>

<br/>

---

<p align="center">
  <sub>MIT — see <a href="./LICENSE">LICENSE</a></sub>
  <br/>
  <sub>Built by the community at <a href="https://github.com/esengine/DeepSeek-Reasonix/graphs/contributors">esengine/DeepSeek-Reasonix</a></sub>
</p>
