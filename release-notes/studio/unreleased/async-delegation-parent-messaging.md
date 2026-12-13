## 新增

- 异步子代理委派：`spawn_agents` 默认以后台模式运行（`run_in_background=true`），立即返回稳定的子代理引用（`subagent_ref`）与 `reasonix.subagent.job.*` 后台任务 ID，父会话不再阻塞等待全部子代理完成；显式传入 `run_in_background=false` 仍保留原同步前台内联返回行为 (fcdcb3d36)。
- 实时引导与双向消息：新增 `send_subagent_message` 工具，支持向运行中的子代理发送实时引导（每分钟 30 次滑动窗口限流与失败退额），并在下一次工具调用边界送达 (fcdcb3d36)。
- 子代理主动汇报：新增 `message_parent` 工具，允许后台子代理向父会话发送带宿主来源标记（`[Mid-turn notice]`，明确区分非用户输入）的阶段性汇报，并提前唤醒父会话的 `wait` (4b3ea5c58)。
- 同引用续跑（Same-Ref Resume）：对已完成的子代理调用 `send_subagent_message` 时，在保留原 `subagent_ref` 与历史对话记录的前提下以新后台任务 ID 续跑，并严格继承只读/计划模式能力上限与会话归属校验 (fcdcb3d36)。
- 独立上下文与证据隔离：后台子代理在独立的取消上下文、作用域事件通道与文件视图中运行，子代理读取或汇报文件内容不会刷新父会话的过时文件视图；前台提升（`PromoteCompletion`）保证终态通知恰好投递一次并保留边界完成结果与证据租约 (29199eeac)。
- Studio 规范子代理状态同步：重新打开会话或通过 `send_subagent_message` 续跑子代理时，从内核规范列表自动同步并在底栏与子代理弹层中展示运行状态及打开入口 (5312da952)。
- Studio 子代理标签页交互优化：子代理标签页支持独立纵向滚动，默认折叠主会话下发任务与接收消息，减少长提示带来的滚动负担 (5312da952)。
- Studio 底部状态栏自适应压缩：`MeterRail` 引入基于 `ResizeObserver` 的渐进式自适应压缩层级（`data-fit`），在不同窗口宽度下平滑切换标签，避免中宽状态下文字被截断或与右侧工作台重叠 (5312da952)。

## 修复

- 修复 Studio 子代理停止按钮调用 `port.cancelJob` / `port.stopToolCall` 时的 `this` 绑定丢失问题，并统一通过规范 `removeMember`/`stopMember` 与后台任务取消链路终止子代理 (a2f7987f8, 5312da952)。
- 修复未启动后台任务的资源清理路径，通过任务终结器释放子代理运行锁与协程，防止泄漏 (29199eeac, fcdcb3d36)。
- 强化子代理归属与安全校验：阻止派生子会话向祖先会话的运行中子代理发送引导，并为收尾中状态返回明确的类型化错误分类 (fcdcb3d36)。

---
<!-- lang:en -->

## New

- Async sub-agent delegation: `spawn_agents` now defaults to background execution (`run_in_background=true`), returning immediately with a stable `subagent_ref` (`sa_...`) and a `reasonix.subagent.job.*` job ID per child so the parent turn does not block; passing `run_in_background=false` continues to run inline in the foreground (fcdcb3d36).
- Live parent-to-child steering: added `send_subagent_message` to deliver live steering to a running child at its next tool boundary, guarded by a rolling 30/min rate limiter with failure refunds and typed error classification (fcdcb3d36).
- Child-to-parent interim notices: added `message_parent` so background children can send host-framed interim notices (`[Mid-turn notice]`, explicitly marked as non-user) to the parent and wake `wait` early (4b3ea5c58).
- Same-ref resume: calling `send_subagent_message` against a finished sub-agent resumes the same `subagent_ref` under a new background job ID from its stored transcript while preserving read-only/plan tool ceilings and session ownership checks (fcdcb3d36).
- Detached context and evidence isolation: background children run with detached turn cancellation, scoped event sinks, isolated file-view ownership (child reads cannot refresh a stale parent file view), and evidence leases; atomic foreground promotion (`PromoteCompletion`) guarantees exactly-once terminal notification and preserves boundary-finished results (29199eeac).
- Studio canonical sub-agent hydration: hydrates canonical sub-agent runs from the kernel on session open and job updates so resumed or reopened sub-agents appear in the status bar chip and agent deck (5312da952).
- Studio sub-agent tab ergonomics: makes sub-agent run tabs independently scrollable and folds the initial task prompt and received steering messages by default (5312da952).
- Studio status rail auto-fit: adds progressive `ResizeObserver`-driven compaction tiers (`data-fit`) on `MeterRail` so the status bar transitions cleanly at every pane width without mid-word clipping or workbench overlap (5312da952).

## Fixed

- Fixed detached `this`-binding on the Studio sub-agent Stop button (`port.cancelJob` / `port.stopToolCall`) and aligned canonical stop routing across `removeMember`/`stopMember` and background job cancellation (a2f7987f8, 5312da952).
- Added job finalizer cleanup (`jobs.WithFinalizer` + `RunHandle.Abort`) so uninvoked jobs reliably release sub-agent run locks and goroutines (29199eeac, fcdcb3d36).
- Hardened ownership and error classification: blocked descendant sessions from steering an ancestor's live child and returned typed settling errors instead of losing rate-limit quota on failed sends (fcdcb3d36).
