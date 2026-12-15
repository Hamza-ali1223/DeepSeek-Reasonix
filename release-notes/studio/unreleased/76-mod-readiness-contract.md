## 新增

- Claude Code mod 的第二阶段补齐了配置、重新构建、进程生命周期与 HTTP 设置的统一边界：用户手工修改配置或直接请求不能绕过主机保留开关。（#18，PR #76）
- 停用 mod 后重新构建会正确结束进程；保留的可复用进程继续使用；修改钩子时间预算或就地升级 mod 会使用正确的替代进程，而不是沿用旧进程。（#18，PR #76）
- 设置写入失败现在报告准确的 `mods.settings_unwritable`，并提供中英文提示。此阶段继续保留公开 mod 控制和显式启用功能，未改变默认关闭状态。（#18，PR #76）

---

<!-- lang:en -->

## New

- Phase 2 of Claude Code mod hosting unifies configuration, rebuild, process ownership, and HTTP settings boundaries. Hand-edited config or direct requests cannot bypass the withheld kernel gate. (#18, PR #76)
- Disabling mods now correctly retires their process on rebuild; identical runtimes remain adopted, while changed hook budgets and in-place upgrades get correct replacements. (#18, PR #76)
- Mod settings write failures now carry their own `mods.settings_unwritable` identity and bilingual user-facing messages. Public mod controls and explicit enablement remain unchanged and off by default. (#18, PR #76)
