# P0 摄像机核心能力验证方案

更新日期：2026-12-05  
状态：原版 `/spectate` 第一人称观察 PASS；CameraOperator 固定机位/滑轨播放 PASS；CameraOperator 不提供目标 POV/目标跟随且无公开 API；操作者异常断线恢复 FAIL；同账号 camera-player 分配被插件拒绝；生产集成仍阻断

## 目标与范围

只验证 OrzMC Live 首版的三项摄像机核心能力：

1. 第一人称观察目标玩家（硬性门槛）。
2. 预设镜头：固定机位、预设路径、玩家跟随。
3. 程序化控制：受信任组件能否调用上述能力。

不在本轮验证自由飞行、OBS、多平台推流、BlueMap、观众队列或完整 Backend。不得在生产服安装插件或执行测试。

## 测试环境

- 独立隔离服：Paper 26.2 build 135。
- Java：25。
- 插件：CameraOperator 2.1.1，JAR SHA-256 `891d6334b2366a70a8e3fb9144c3682f80a6fccd931d26b1fa2778100009577f`。
- 测试账号：`camera_test`（OP 管理/摄像机操作测试账号）、`target_a`（非 OP 目标玩家）。
- `camera_test` 仅在隔离服中授予 OP，用于验证插件管理命令；这不代表生产摄像机账号需要 OP。后续需要单独验证最低权限和桥接调用。
- 所有结果记录 Minecraft 版本、Paper 构建号、Java 版本、插件版本和权限配置。

## A. 第一人称观察（P0，先测）

### A1. 原版机制基线

Java Edition `/spectate` 命令允许 Spectator 玩家观察实体；目标为玩家时，默认视角为目标玩家的第一人称视角。若观察者与目标相距较远，命令会采用摄像机跟随模式，而不是默认第一人称视角。

- `/spectate <target>`：命令执行者开始观察目标。
- `/spectate <target> <player>`：指定在线玩家作为观察者。
- `/spectate`：停止观察。

原版命令权限等级为 2；普通玩家默认没有该权限。T1 已通过隔离服控制台执行指定观察者形式，摄像机账号无需 OP。

### A2. T1 原版基线结果：PASS

- [GitHub Actions Run #26](https://github.com/OrzMC/OrzMCLive/actions/runs/47354165230)。
- Paper 26.2 / Java 25；两个离线客户端成功加入。
- 目标玩家转向后，观察者画面同步目标第一人称视角。
- 观察者按 Shift 后，目标再移动，观察者视角保持独立，确认已退出观察。
- 该 PASS 只证明原版 `/spectate` 基线，不代表 CameraOperator 已通过。

### A3. CameraOperator 第一人称观察：静态检查不支持；原版机制已通过

对 CameraOperator 2.1.1 JAR 的类与字节码进行检查：
- `CameraSession` 的摄像机实现通过 `Player.teleport` 将独立摄像机玩家移动到固定点/滑轨路径；`assignCamera` 将指定玩家切换为 Spectator、隐身并从其他玩家视野隐藏。
- JAR 中未发现 `setSpectatorTarget` 或调用原版 `/spectate` 的实现路径。因此不能把 CameraOperator 的独立摄像机玩家误认为目标第一人称 POV。
- T1 已通过原版 `/spectate` 实测第一人称视角同步和 Shift 退出。首版可采用混合方案：原版 `/spectate` 负责玩家第一人称观察，CameraOperator 负责固定机位与滑轨预设镜头。

**结论：** CameraOperator 2.1.1 本身不具备已确认的目标第一人称观察能力；OrzMC Live 的第一人称要求可由 Paper 原版 `/spectate` 基线满足，但仍需在最终控制桥接中验证权限与异常恢复。

## B. 预设镜头（P0）

T2 已通过固定机位保存/列表/播放、8 秒滑轨插值、独立摄像机玩家分配/隐藏/恢复。CameraOperator 的 live 模式是操作者移动驱动的摄像机，不是跟随目标玩家；第一人称观察由原版 `/spectate` 提供。剩余验证聚焦数据持久化、最小权限和受信任程序化桥接。

1. 固定机位和滑轨播放已通过隔离截图验证。
2. 验证配置在 Paper 重启后的持久化。
3. 验证目标离线、跨维度、插件重启时的清理与恢复。
4. 确认首版是否需要 live 模式；当前它是操作者驱动的手持/稳定/电影镜头，不是目标跟随。

**通过标准：** 固定机位和预设路径可重复使用；重启后数据可恢复；切换不会卡死或留下不可恢复状态。

## C. 程序化控制（P0）

### C1. CameraOperator 2.1.1 集成入口检查：未提供受支持的公开 API

对 JAR 进行类结构检查：
- `CameraOperatorPlugin` 仅公开 `onEnable()` / `onDisable()`，session 与 data 字段均为 private，没有公开 getter、Bukkit Service 或 API 注册入口。
- 虽然 `CameraSession`、`CameraData` 类本身为 public，但插件没有向外暴露实例，不能视为可用的集成 API。
- `/cam` 命令处理器拒绝非 Player 的 CommandSender；`cameraoperator.admin` 权限默认 OP。因此 RCON/控制台不能直接执行 `/cam`，也不应通过任意命令字符串绕过权限边界。

**结论：** 当前 JAR 没有可直接依赖的受支持程序化接口。后续需在不改动生产插件的前提下，评估独立受信任桥接/适配层，或向上游请求正式 API；不能把反射访问 private 字段作为稳定方案。

### C1.1. 操作者异常断线恢复：FAIL（Run #14）

[Run #14](https://github.com/OrzMC/OrzMCLive/actions/runs/47499782372) 在 `target_a` 已被分配为摄像机玩家时，强制断开操作者 `camera_test`。目标客户端没有收到状态恢复消息，截图仍无生命值/快捷栏 HUD，表明摄像机玩家仍处于 Spectator/摄像机状态。

JAR 静态检查与运行结果一致：`CameraListener.onQuit` 对摄像机玩家断线调用 `releaseCamera()`，但对操作者断线只调用 `clearOperator()`，没有释放摄像机玩家。该问题会导致异常退出后目标玩家滞留在摄像机状态，是生产使用阻断项。

**修复要求：** 操作者断线时必须释放摄像机玩家并恢复其进入摄像机前的状态；同时覆盖服务端崩溃/插件禁用时的安全恢复。当前没有修改外部插件或生产服务器。

### C2. 首版控制架构约束

1. 原版 `/spectate` 用于目标第一人称 POV；CameraOperator 用于固定机位和滑轨。
2. 摄像机操作者账号只授予 `cameraoperator.admin` 最小权限，不授予 OP；需先在隔离服验证该权限节点即可使用全部必要命令。
3. 受信任桥接层只暴露固定命令白名单和结构化参数；不向浏览器暴露 RCON，也不允许任意命令字符串。
4. 先解决 Run #14 操作者断线后摄像机玩家无法恢复的问题，再对目标离线、死亡/重生、跨维度、重复调用和插件重启验证停止/恢复行为。

**通过标准：** 至少有一种可维护、受权限约束且有明确结果反馈的程序化调用方式。当前状态仍为 NOT IMPLEMENTED / NOT TESTED。

## 隔离测试执行约束

- 所有测试仅运行在 GitHub Actions 临时 Paper 测试服。
- 不连接 OrzMC 生产服务器，不使用生产凭据。
- 不修改 OrzMCPlugin、RealTime 或生产服务器。
- PR #2 保持 Draft，不自动合并。
- T0/T1/T2 的 CI 绿色只证明对应自动化断言完成；截图仍需人工检查。

## 当前结果

| 阶段 | 结果 | 证据 |
|---|---|---|
| T0 双客户端基础设施 | PASS | [Run #26](https://github.com/OrzMC/OrzMCLive/actions/runs/47354165230) |
| T1 原版第一人称观察与 Shift 退出 | PASS（人工检查截图） | [Run #26](https://github.com/OrzMC/OrzMCLive/actions/runs/47354165230) |
| T2 JAR 校验、Paper 加载、OP/非 OP 命令路径 | PASS | [Run #6](https://github.com/OrzMC/OrzMCLive/actions/runs/47493611418) |
| T2 固定机位保存/列表、测试模式恢复 | PASS | [Run #7](https://github.com/OrzMC/OrzMCLive/actions/runs/47496328324) |
| T2 固定机位播放 | PASS（红色标记物与镜头朝向对照） | [Run #10](https://github.com/OrzMC/OrzMCLive/actions/runs/47497805551) |
| T2 独立摄像机玩家隐藏与状态恢复 | PASS（双客户端截图） | [Run #10](https://github.com/OrzMC/OrzMCLive/actions/runs/47497805551) |
| T2 滑轨插值播放 | PASS（8 秒路径起点/中点/终点截图） | [Run #13](https://github.com/OrzMC/OrzMCLive/actions/runs/47498947194) |
| CameraOperator 第一人称 POV | 不支持（JAR 静态检查未发现原版 spectate 接口） | 使用原版 `/spectate` |
| 原版玩家第一人称跟随/退出 | PASS | [Run #26](https://github.com/OrzMC/OrzMCLive/actions/runs/47354165230) |
| CameraOperator live 玩家跟随 | 不提供（live 模式跟随操作者位移） | JAR 静态检查 |
| CameraOperator 公开 API | NOT AVAILABLE（无 getter/Service；命令要求 Player） | JAR 静态检查 |
| 操作者异常断线时摄像机玩家恢复 | FAIL（仍滞留摄像机模式） | [Run #14](https://github.com/OrzMC/OrzMCLive/actions/runs/47499782372) |
| 程序化控制桥接 | NOT TESTED | 待 C2 |

## 安全设计

异常恢复与首版临时安全拓扑见 [CameraOperator 异常恢复与首版安全边界](cameraoperator-recovery-design.md)。在恢复测试通过前，不允许把真实玩家分配为另一个操作者的摄像机玩家。

## 资料

- [Minecraft Wiki：/spectate 命令](https://minecraft.wiki/w/Commands/spectate)
- [CameraOperator 2.1.1：Spigot 资源页](https://www.spigotmc.org/resources/cameraoperator.139440/)
- [CameraOperator 上游仓库](https://github.com/acorik/MultiCamStreamMC)
- [隔离测试框架评估与 CI 方案](isolated-test-harness.md)


### C1.2. 同账号操作者/摄像机玩家分配：REJECTED（Run #15）

[Run #15](https://github.com/OrzMC/OrzMCLive/actions/runs/47507183839) 验证 `/cam operator` 后执行 `/cam camera camera_self`，CameraOperator 返回“操作者和摄像机必须是不同玩家”。因此同账号方案不可用，测试未进入摄像机玩家断线清理步骤，也没有验证重连恢复。该场景已改为断言插件拒绝自分配；Run #15 的失败属于原测试预期错误，不是插件崩溃。

**当前安全结论：** 不存在已验证可用的 CameraOperator 异常断线安全拓扑。Run #14 的独立 camera-player 卡在 Spectator/隐藏状态的问题仍是生产阻断项；不得将普通玩家或专用账号分配为 camera player，直至修复并通过隔离恢复回归。
