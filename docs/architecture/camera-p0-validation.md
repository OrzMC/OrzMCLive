# P0 摄像机核心能力验证方案

更新日期：2026-12-05  
状态：T1 原版 `/spectate` 第一人称观察已通过；T2 插件加载、权限路径、固定机位保存/列表/播放、滑轨插值播放、测试模式恢复、独立摄像机玩家分配/清除与对操作者隐藏已通过；CameraOperator 第一人称 POV、玩家跟随和程序化控制仍待验证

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

### A3. CameraOperator 观察能力：待测

下一步在独立测试服中确认插件自身能否满足第一人称观察要求，不能从命令名称或产品介绍推断：

1. 根据插件实际交互流程，建立摄像机操作者与摄像机玩家的关联。
2. 让目标玩家移动、转向、跳跃，记录摄像机画面是否为真实第一人称同步，而不是第三人称跟随。
3. 测试摄像机退出/停止后能否恢复自身视角。
4. 覆盖目标死亡/重生、离线/重新加入、跨维度及距离变化。
5. 若插件自身不能提供第一人称，单独记录是否可由受信任服务端桥接调用原版 `/spectate`；不得把普通摄像机账号提升为 OP。

**通过标准：** 稳定呈现目标玩家第一人称视角；目标动作同步；可明确退出并恢复；异常情况下不残留错误观察状态。

## B. 预设镜头（P0）

T2 已验证固定机位保存与列表、测试模式进入/退出及自身状态恢复；Run #7 截图显示测试模式 HUD 隐藏、退出后 HUD 恢复。但固定机位实际播放尚未得到可靠断言。独立摄像机玩家分配/清除恢复已通过 Run #8；该流程确认 `/cam camera <player>` 将指定玩家变成独立摄像机，而不是目标 POV。下一阶段按最小风险顺序验证：

1. 使用 OP 测试账号在测试世界中保存一个固定机位，确认名称、槽位和坐标/朝向。
2. 用 `/cam list` 核对保存结果；重新进入项目或重启后检查持久化。
3. 创建起点/终点滑轨，测试 `/cam slider start`、`/cam slider end` 与播放时长。
4. 验证 `/cam play <name>` 的实际画面和播放结束状态。
5. 测试 `/cam camera <player>` 的真实语义：它是指定摄像机玩家，还是将摄像机分配给目标玩家。
6. 验证 `/cam live on <mode>`、`/cam live off`；仅保留首版必要能力。
7. 测试目标离线、跨维度、插件重启和 Paper 重启后的状态。

**通过标准：** 固定机位和预设路径可重复使用；玩家跟随语义明确且稳定；切换不会卡死或留下不可恢复状态。

## C. 程序化控制（P0）

### C1. CameraOperator 2.1.1 集成入口检查：未提供受支持的公开 API

对 JAR 进行类结构检查：
- `CameraOperatorPlugin` 仅公开 `onEnable()` / `onDisable()`，session 与 data 字段均为 private，没有公开 getter、Bukkit Service 或 API 注册入口。
- 虽然 `CameraSession`、`CameraData` 类本身为 public，但插件没有向外暴露实例，不能视为可用的集成 API。
- `/cam` 命令处理器拒绝非 Player 的 CommandSender；`cameraoperator.admin` 权限默认 OP。因此 RCON/控制台不能直接执行 `/cam`，也不应通过任意命令字符串绕过权限边界。

**结论：** 当前 JAR 没有可直接依赖的受支持程序化接口。后续需在不改动生产插件的前提下，评估独立受信任桥接/适配层，或向上游请求正式 API；不能把反射访问 private 字段作为稳定方案。

### C2. 首版控制架构约束

1. 原版 `/spectate` 用于目标第一人称 POV；CameraOperator 用于固定机位和滑轨。
2. 摄像机操作者账号只授予 `cameraoperator.admin` 最小权限，不授予 OP；需先在隔离服验证该权限节点即可使用全部必要命令。
3. 受信任桥接层只暴露固定命令白名单和结构化参数；不向浏览器暴露 RCON，也不允许任意命令字符串。
4. 对目标离线、死亡/重生、跨维度、重复调用和插件重启验证停止/恢复行为。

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
| T1 原版第一人称观察与退出 | PASS（人工检查截图） | [Run #26](https://github.com/OrzMC/OrzMCLive/actions/runs/47354165230) |
| T2 JAR 校验、Paper 加载 | PASS | [Run #6](https://github.com/OrzMC/OrzMCLive/actions/runs/47493611418) |
| T2 OP/非 OP 命令路径 | PASS（客户端截图和日志） | [Run #6](https://github.com/OrzMC/OrzMCLive/actions/runs/47493611418) |\n| T2 固定机位保存/列表、测试模式退出恢复 | PASS（自动化步骤与截图） | [Run #7](https://github.com/OrzMC/OrzMCLive/actions/runs/47496328324) |\n| T2 固定机位实际播放 | PASS（切换前后视角及红色标记物截图对照） | [Run #10](https://github.com/OrzMC/OrzMCLive/actions/runs/47497805551) |\n| T2 独立摄像机玩家分配/清除、操作者视角隐藏、目标状态恢复 | PASS（双客户端截图与恢复消息） | [Run #10](https://github.com/OrzMC/OrzMCLive/actions/runs/47497805551) |
| CameraOperator 第一人称 POV | 不支持（JAR 静态检查未发现原版 spectate 接口） | 使用原版 `/spectate` |
| 原版第一人称 POV/退出 | PASS | [Run #26](https://github.com/OrzMC/OrzMCLive/actions/runs/47354165230) |
| 固定机位播放 | PASS | [Run #10](https://github.com/OrzMC/OrzMCLive/actions/runs/47497805551) |\n| 滑轨插值播放 | PASS（8 秒路径的起点/中点/终点截图可见相对标记物移动） | [Run #13](https://github.com/OrzMC/OrzMCLive/actions/runs/47498947194) |
| 独立摄像机玩家恢复/隐私隐藏 | PASS | [Run #10](https://github.com/OrzMC/OrzMCLive/actions/runs/47497805551) |\n| 原版玩家第一人称跟随/退出 | PASS | [Run #26](https://github.com/OrzMC/OrzMCLive/actions/runs/47354165230) |
| CameraOperator live 玩家跟随 | 不提供（代码跟随操作者位移，不是目标玩家） | JAR 静态检查 |
| CameraOperator 公开 API | NOT AVAILABLE（无 getter/Service；命令要求 Player） | JAR 静态检查 |
| 程序化控制桥接 | NOT TESTED | 待 C2 |

## 资料

- [Minecraft Wiki：/spectate 命令](https://minecraft.wiki/w/Commands/spectate)
- [CameraOperator 2.1.1：Spigot 资源页](https://www.spigotmc.org/resources/cameraoperator.139440/)
- [CameraOperator 上游仓库](https://github.com/acorik/MultiCamStreamMC)
- [隔离测试框架评估与 CI 方案](isolated-test-harness.md)
