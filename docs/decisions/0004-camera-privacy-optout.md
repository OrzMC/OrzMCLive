# ADR-0004：摄像机目标隐私退出与排除名单

- Status: ACCEPTED（用户于 2026-12-08 以“继续”批准推荐选项 C；已实现并通过隔离回归）
- Date: 2026-12-08
- Owners: OrzMC

## Context

`docs/product/requirements.md` 把隐私退出纳入首版范围：

- 第 33 行：第一人称观察必须支持，并纳入首版验收；需确认实现机制、隐私退出机制及玩家离线/跨维度行为。
- 第 50 行：第一人称观察必须在隐私授权范围内工作；被观察玩家应可退出公开观察。
- 第 52 行：玩家隐私设置对观测和展示生效。

当前状态：

- 玩家离线与跨维度行为已由 `camera-recovery-target-offline`（T4a）与 `camera-recovery-cross-dimension`（T8）覆盖。
- **隐私退出机制完全没有设计，也没有实现**：适配层允许操作者把任何在线玩家分配为独立摄像机玩家，目标既不能拒绝，也不能自行退出。
- ADR-0003 的恢复适配器只负责“分配后能恢复”，不负责“是否应该分配”。

风险：在补上退出机制前，把真实玩家作为摄像机目标投入生产会让玩家在不知情的情况下被长期展示，直接违反第 50 行。

## Options

### A. 适配层命令入口（玩家自助）

- 目标玩家执行 `/camera-recovery optout` / `optout <player>`（管理员）维护自己的排除状态。
- 适配层在 `start` 时检查目标是否在排除名单中，命中则拒绝并记录审计日志。
- 优点：无需额外配置运维；玩家自助。
- 缺点：需要新的权限节点与命令面；玩家必须先知道该命令；离线玩家的设置需要持久化位置（账本文件还是独立配置）。

### B. 配置文件排除名单

- `plugins/OrzMCCameraRecovery/config.yml` 中 `optout: [uuid 或 name ...]`，由管理员维护。
- 优点：实现最小、审计清晰、无需新命令。
- 缺点：玩家不能自助退出；每次变更需要管理员操作并重载/重启。

### C. A + B 组合（推荐）

- 配置名单用于“管理员强制排除”，命令入口用于“玩家自助排除”，两者取并集。
- 排除状态持久化在 `plugins/OrzMCCameraRecovery/optout.yml`（UUID 优先，名字仅作展示）。
- `start` 被拒绝时：给操作者明确原因（`target opted out of camera observation`），给目标一个可选提示（是否提示本身也是隐私问题，见待决策项），并写审计日志。
- 优点：满足“可退出”与“管理员可维护排除名单”两条要求。
- 缺点：命令面与持久化文件增加，需要权限节点与测试。

### D. 不做，交由后续阶段

- 记录为 P0 未完成项，禁止生产使用。
- 优点：不扩大当前实现范围。
- 缺点：首版验收不通过（requirements 明确要求）。

## Decision

采纳 **C**：配置名单 + 玩家自助命令，状态持久化到独立 `optout.yml`，`start` 拒绝并审计。

## Consequences

- 若采纳 C，需要新增：权限节点（例如 `orzmc.camera.optout`）、`optout`/`optin` 命令、`optout.yml` 持久化、`start` 校验、审计日志与隔离回归场景。
- 需要回答的语义问题（下方 Unresolved）。
- 与其他子系统的一致性：未来的控制平面（P2/P3）也必须读取同一份排除状态，不能只依赖适配层。

## Unresolved（待决策）

1. 排除粒度：永久排除 vs 会话级（本次直播）退出？
2. 是否需要区分“第一人称观察”与“固定机位/滑轨”（后者可能不含目标玩家本人）？
3. 被排除玩家作为目标时，是否通知操作者之外的人（例如管理员频道）？
4. 离线玩家的排除状态是否允许管理员修改？
5. 排除是否影响原版 `/spectate` 路径（首版第一人称能力）？本 ADR 只覆盖 CameraOperator 适配层。

## Validation

采纳后需要的最小验收：

1. 目标执行 `optout` 后，`start` 被拒绝，操作者收到明确原因，审计日志记录。
2. 目标执行 `optin` 后可恢复分配。
3. 配置名单中的玩家（含离线）同样被拒绝。
4. 排除状态在插件禁用/服务器重启后保持。
5. 非授权玩家不能修改他人的排除状态。
6. 每个场景都包含服务端日志断言；不得只用聊天消息作为通过证据。

---

## Implementation（2026-12-08）

实现位置：`plugin/camera-bridge`（`OptOutRegistry` + `CameraRecoveryPlugin`）。

### 采用的语义（用户以"继续"批准选项 C；以下为落地默认值，如需调整请提出）

| 问题 | 采用值 | 理由 |
|---|---|---|
| 排除粒度 | 永久，直到 `optin` | requirements 要求"可退出公开观察"；会话级语义尚未定义 |
| 是否覆盖固定机位/滑轨 | 覆盖：所有通过适配层分配该玩家为独立摄像机玩家的会话都被拒绝 | 适配层只通过分配该玩家实现预设拍摄，统一拒绝最简单也最安全 |
| 通知范围 | 仅操作者收到提示 + 服务端审计日志；不广播 | 广播"某人退出了观察"本身就是隐私泄露 |
| 离线玩家 | 管理员可通过 `config.yml` 名单排除 | 满足"管理员可维护排除名单" |
| 原版 `/spectate` | 不在本 ADR 范围 | 范围控制；需单独设计与决策 |

### 命令与权限

- `/camera-recovery optout` / `optin`（自己）：`orzmc.camera.optout`，`default: true`。
- `/camera-recovery optout <player>` / `optin <player>`（管理员代为设置）：`orzmc.camera.manage`。
- `/camera-recovery` 命令本身不再声明命令级 `permission`，由子命令分别校验；`status`/`clear`/`start` 仍需 `orzmc.camera.manage`。

### 状态与持久化

- `config.yml`：`optout.uuids`（优先）与 `optout.names`（名字兜底，改名会失效，仅作离线名单便利）。
- `optout.yml`：`optedOut.<uuid>.{name,at,by}`，只写标量键，避免 `YamlConfiguration#set(path, Map)` 的内存 section 陷阱。
- 审计日志：`CAMERA_RECOVERY_OPTOUT_READY`、`CAMERA_RECOVERY_OPTOUT_CHANGED target=… name=… optedOut=… by=self|<uuid> changed=… effective=…`、`CAMERA_RECOVERY_OPTOUT_ENDS_SESSION`、`CAMERA_RECOVERY_START_REJECTED … reason=target-opted-out source=config|self|admin`。

### 行为

1. `start` 命中排除状态即拒绝，操作者收到 `Target has opted out of camera observation.`，不写账本、不分配摄像机。
2. 会话进行中目标执行 `optout`：立即以操作者身份释放上游（操作者离线则记录 `CAMERA_RECOVERY_OPTOUT_UPSTREAM_SKIPPED`），恢复目标并将会话置 `RESTORED`、`reason=target-optout`。
3. `optin` 后可以重新被分配。

### 验证（[Run #47998634033](https://github.com/OrzMC/OrzMCLive/actions/runs/47998634033)，10/10 job 全绿）

场景 `camera-recovery-privacy-optout`：

- `CAMERA_RECOVERY_OPTOUT_READY … selfRows=0 configUuids=0 configNames=1`（`server-files` 注入的管理员名单已加载）。
- 自助退出：`OPTOUT_CHANGED … optedOut=true by=self changed=true effective=true` → `START_REJECTED … reason=target-opted-out source=self` → `assert_no_log` 确认没有 `CAMERA_RECOVERY_START`。
- 重新加入：`OPTOUT_CHANGED … optedOut=false … effective=false` → `CAMERA_RECOVERY_START` 成功。
- 会话中退出：`OPTOUT_ENDS_SESSION` → `RESTORED reason=target-optout` → `optout-gamemode=matches-baseline`。
- 管理员名单：`START_REJECTED … reason=target-opted-out source=config`。
- 无权修改他人：`cam_opt_config` 收到 `You do not have permission to change another player's setting.`，目标排除状态未被改动。

### 仍未覆盖

- `optout.yml` 跨进程重启持久化已覆盖：Run #47999717586 的 paper-privacy-persist job 由第一个进程写入自助排除行，抽取后注入第二个全新进程；冷启动日志为 `CAMERA_RECOVERY_OPTOUT_READY … selfRows=1`，`start` 仍被拒绝（`source=self`），之后 `optin` 才允许分配。
- 原版 `/spectate` 路径是否也应遵守同一排除名单（本 ADR 不覆盖）。
- 排除状态与控制平面（P2/P3）的同步；未来必须读同一份状态。
- 排除名单规模与运维成本未评估。
