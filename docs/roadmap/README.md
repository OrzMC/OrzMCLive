# 路线图与阶段验收

当前主线为 **P0 摄像机核心能力验证**。本次用户已明确批准独立恢复适配器实现；批准仅覆盖 OrzMCLive 内的适配器和隔离测试，不包括生产部署。

## D0 — 方案基线
- [x] 产品定位、总体架构和模块边界文档
- [x] 控制平面与媒体平面分离
- [x] 第一阶段单摄像机、OBS 直推
- [x] 安全、协议、部署和验证文档
- [x] 控制平面消息契约、命令 ACK/幂等/租约代次设计
- [x] OBS 双平台独立健康监控与 72 小时可靠性验收方案

## P0 — 摄像机核心能力验证（当前主线）

严格按顺序验证：
A. 原版 `/spectate` 目标玩家第一人称视角；
B. CameraOperator 2.1.1 固定机位与预设路径；
C. 不授予摄像机账号 OP、不暴露 RCON 的受限程序化控制和异常恢复。

所有集成测试仅限 Paper 26.2 + Java 25 临时隔离服务器。

**已验证：**
- A PASS：原版 `/spectate` 第一人称同步与 Shift 退出（Run #26）。
- B 部分 PASS：CameraOperator 2.1.1 固定机位、滑轨和正常 clear 通过。
- B 阻断：操作者异常断线后独立 camera-player 无法恢复（Run #47519096721）。
- C 原始路线未通过：CameraOperator 无公开 session API，`/cam` 不接受控制台调用。
- ADR-0003 已由用户批准，选择自有 Paper 适配层包裹摄像机分配流程。
- 恢复适配层隔离回归 PASS（Run #47851359971，Paper 26.2 build 135 / Java 25）：
  - 操作者断线恢复目标原始状态（游戏模式/位置/物品栏由服务端自证）。
  - 正常 clear、重复 clear、二次会话幂等。
  - 目标离线：账本持久化 `RECOVERY_PENDING`，并发会话被拒绝。
  - 跨服务器进程重启的重连恢复：新进程加载账本并恢复。
  - 离线账本回归测试 10/10（修复前 7 个失败）。
  - 适配层会话内的固定机位与滑轨播放 PASS（Run #47959271082），恢复后状态与基线一致。
- 目标死亡/重生不触发恢复：缺陷已在隔离环境复现（Run #47959271082），恢复语义待用户决策（完全回滚 / 只恢复控制状态 / 死亡即终止会话）。

**P0 验证项已全部关闭（2026-12-08 收尾，见文末「P0 状态」表）：**
- 死亡/重生恢复：用户选定选项 B（只恢复控制状态），`camera-recovery-target-respawn` PASS。
- 跨维度恢复：`camera-recovery-cross-dimension` PASS。
- 最小权限：`camera-recovery-least-privilege` PASS。
- 隐私退出/排除名单：[ADR-0004](../decisions/0004-camera-privacy-optout.md) ACCEPTED，`camera-recovery-privacy-optout` PASS。

**明确不做（框架限制，已记录偏差）：**
- 纯客户端重连交互（固定版本 fukurou 不支持；由跨进程账本恢复覆盖同一代码路径）。
- 多摄像机：上游 2.1.1 只支持一组全局 operator/camera pair。

**当前状态：**
- 独立插件位于 `plugin/camera-bridge`，实现说明见 `plugin/camera-bridge/README.md`。
- 使用持久化快照和会话账本；操作者退出时恢复在线目标，目标重连时恢复待处理会话。
- PR #4 保持 Draft，不合并。
- 隔离回归全绿（Run #47999717586，11/11 job）。

**生产安全门禁：** 恢复、重连、重启、幂等与隐私退出均已在隔离环境通过；但**生产部署尚未获批准**，在用户明确批准前，仍禁止将真实玩家分配为另一个操作者的独立 camera player。

**P0 退出条件：** 第一人称观察通过；预设镜头满足首版；程序化控制具备受限调用方式；异常恢复、重连、重启和幂等恢复通过隔离回归；用户批准技术路线。

## P1 — 直播基础设施验证

验证 OBS 采集、Bilibili/YouTube 各自推流、平台侧实际帧健康、自动恢复、72 小时连续运行、上行带宽和服务器资源隔离。

**入口条件：** P0 技术路线已批准（2026-12-08）；P1 具体层级（L1–L4）需要单独授权。

**设计基线：** [ADR-0005](../decisions/0005-streaming-health-and-acceptance.md)（已批准 A1–A4、采纳 D1–D7）与 [P1 验证计划](../architecture/p1-streaming-validation.md)。

**当前进度：** L1 已批准；L2 已实现于 `streaming/`（只读探测、本地回环实验台、ffprobe 观众端探针、零依赖、离线测试与 CI）；**L3 已通过**：

- runner 侧冒烟：测试图案 60.27s / 118 ok（Run #48746316409），Linux 屏幕捕获 60.0s / 30.13fps / 112 ok（Run #48749522082）。
- **直播机真机（2026-12-12）**：Minecraft 窗口采集 + Stereo Mix 系统声音 + 1920x1080@60fps，`broadcast-completed` 且平台 `healthStatus=good`；Live API 与固定直播码两种模式均通过。
- **故障注入**：杀 ffmpeg → supervisor 退避重启；杀客户端 → 宿主重启客户端并重建直播；定时停止 → 优雅收尾；三次均恢复至平台 `good`。
- 细节见 `docs/operations/host-acceptance-checklist.md` 附录 B。

**剩余：** L4 长稳等待机器与时间窗口（受频道每日直播次数限制，可能需要分片）。

**待决策：** Bilibili 平台层健康信号来源（**现实障碍：账号粉丝量未达标，暂时拿不到推流码，Bilibili 线冻结**）、观众端探测方式、可接受的中断门槛、是否允许真实账号推流。L4 执行形态已由 [ADR-0010](../decisions/0010-l4-longrun-segmentation.md) 给出推荐方案（待批准）；无人值守登录方案见 [ADR-0011](../decisions/0011-unattended-login.md)。
**退出条件：** 五层健康指标在双平台上都有数据且能识别“假在推”；故障注入矩阵全部有检测与恢复证据；控制平面不可用不影响媒体路径；长稳达到约定时长与门槛；证据不含任何凭证。

## P2 — 状态观测

确定 Paper 事件采集、低频采样、隐私策略、Backend 状态同步和 Web 页面需求。

## P3 — 互动控制

验证身份、队列、单控制权、租约、管理员接管、审计和滥用防护。

## P4 — 自动摄影

先规则评分，再评估事件识别和 AI 摄影。自动摄影不得妨碍管理员接管。

## 阶段门禁

本次批准仅覆盖 P0 恢复适配器与隔离验收。进入后续 P1/P2/P3/P4 实现前仍需单独批准。
## P0 进展明细（2026-12-08）

已通过（隔离 Paper 26.2 build 135 / Java 25，全绿运行 [Run #47967021232](https://github.com/OrzMC/OrzMCLive/actions/runs/47967021232)，9/9 job）：

| 能力 | 场景 |
|---|---|
| 账本往返与操作者查找 | `CameraSessionStoreTest`（10/10 离线） |
| 操作者断线恢复 + 服务端自证状态 | `camera-recovery-operator-disconnect` |
| 正常/重复 clear、二次会话幂等 | `camera-recovery-operator-clear` |
| 目标离线持久化 + 拒绝并发会话 | `camera-recovery-target-offline` |
| 适配层会话内预设机位/滑轨播放 + 恢复 | `camera-recovery-preset-playback` |
| 目标死亡重生恢复（选项 B：只恢复控制状态） | `camera-recovery-target-respawn` |
| 跨维度（下界）恢复 | `camera-recovery-cross-dimension` |
| 非 OP 操作者最小权限 | `camera-recovery-least-privilege` |
| 跨服务器进程重启的重连恢复 | `camera-recovery-restart-seed` + `-recover` |

P0 剩余：

1. **隐私退出/排除名单**：设计见 [ADR-0004](../decisions/0004-camera-privacy-optout.md)（PROPOSED，待决策）。
2. 纯客户端重连与进程内真实重启：固定版本 fukurou 不支持，已用等价路径覆盖并记录偏差（`docs/architecture/isolated-test-harness.md` §8）。
3. 多摄像机：上游 CameraOperator 2.1.1 只支持单组全局 operator/camera pair，P0 明确不支持。
4. P0 技术路线批准（用户）与生产部署批准（未批准，禁止将真实玩家投入生产）。

## 隐私退出（ADR-0004，已实现）

- 采纳选项 C：`config.yml` 管理员名单（`optout.uuids` / `optout.names`）+ 玩家自助 `/camera-recovery optout|optin`，状态存 `optout.yml`。
- `start` 命中排除状态即拒绝（`START_REJECTED reason=target-opted-out source=config|self`），不分配摄像机、不写账本。
- 会话进行中目标退出：立即释放上游并恢复目标，会话置 `RESTORED`（`reason=target-optout`）。
- 隔离验证：[Run #47998634033](https://github.com/OrzMC/OrzMCLive/actions/runs/47998634033)（10/10 job 全绿，场景 `camera-recovery-privacy-optout`）。
- 未覆盖：`optout.yml` 跨进程持久化、原版 `/spectate` 是否遵守同一名单、与控制平面（P2/P3）同步。

P0 剩余（在隐私实现之后）：

1. P0 技术路线已批准（2026-12-08）。后续阶段（P1）需要单独授权。
2. 生产部署批准（未批准）。
3. 纯客户端重连 / 进程内真实重启：框架限制，已用等价路径覆盖并记录偏差。
4. 多摄像机：上游只支持单组全局 pair，明确不支持。

## P0 状态（2026-12-08 收尾）

隔离回归全绿：[Run #47999717586](https://github.com/OrzMC/OrzMCLive/actions/runs/47999717586)（11/11 job）

P0 退出条件逐项对照：

| 退出条件 | 状态 |
|---|---|
| A 原版 `/spectate` 第一人称 | PASS（Run #26） |
| B 预设机位与滑轨满足首版 | PASS（裸用 Run #10/#13；经适配层 Run #47959271082） |
| C 受限程序化控制（白名单命令、无 RCON） | PASS（适配层命令面 + ADR-0003） |
| 异常恢复 | PASS |
| 重连恢复 | PASS（等价路径：跨进程账本 + 冷启动重连） |
| 重启恢复 | PASS（等价路径：跨进程账本；进程内重启受框架限制） |
| 幂等恢复 | PASS（T3 两轮 + T7 不重复恢复断言） |
| 状态保真（物品栏/位置/模式/可见性） | PASS（插件 VERIFY + 服务端自证） |
| 死亡重生 / 跨维度 | PASS（T7 / T8） |
| 隐私退出与排除名单 | PASS（T10，含跨进程持久化） |
| 最小权限（无 OP 操作者） | PASS（T9） |
| 用户批准技术路线 | 已批准（2026-12-08） |
| 生产部署 | 未批准（禁止） |

已知不支持/未覆盖：

- 多摄像机：CameraOperator 2.1.1 只有一组全局 operator/camera pair。
- 纯客户端重连与进程内真实重启：pinned fukurou 无对应动作。
- 原版 `/spectate` 是否遵守同一排除名单：未纳入 P0 范围。
- 排除状态与控制平面（P2/P3）同步：未实现。

**L3 补充（2026-12-11）**：三平台采集与音频路径已实现（Windows `gdigrab`+dshow、Linux `x11grab`+pulse monitor、macOS `avfoundation` 同源）；真实推流已通过测试图案（60.27s）、Linux 桌面捕获（60.0s/30.13fps）、桌面+合成音轨（45.0s/83 ok 采样/0 丢帧）。**Live API 全链路已通过**（Run #48772246518：建流→绑定→自动开播→推流 30s→结束→`health=good`→清理）。剩余：三平台**真实系统声音**与 Minecraft 画面在直播机上的实机验证，以及 supervisor 在直播机上的崩溃重连实测。验收流程见 [直播机验收清单](../operations/host-acceptance-checklist.md)（含环境自检与 JSONL 报告工具）。

**上游依赖（已提 issue，不在本仓库实现）：** 无人值守自动进服需要 `orzmc client` 支持 `--server/-s`；
已提交 [OrzMC/OrzMC#337](https://github.com/OrzMC/OrzMC/issues/337)。
在上游落地前，进服仍需人工点击，或由服务器侧为该账号配置免登录。
