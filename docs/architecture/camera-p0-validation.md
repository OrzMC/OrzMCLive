# P0 摄像机核心能力验证方案

更新日期：2026-12-04  
状态：T1 原版 `/spectate` 已通过；T2 CameraOperator 集成因原始 JAR 获取/校验未完成而 BLOCKED

## 目标与范围

只验证 OrzMC Live 首版的三项摄像机核心能力：

1. 第一人称观察目标玩家（硬性门槛）。
2. 预设镜头：固定机位、预设路径、玩家跟随。
3. 程序化控制：受信任组件能否调用上述能力。

不在本轮验证自由飞行、OBS、多平台推流、BlueMap、观众队列或完整 Backend。不得在生产服安装插件或执行测试。

## 测试环境

- 独立隔离服：Paper 26.2。
- Java：25。
- 测试对象：原版 `/spectate`；CameraOperator 2.1.1。
- 账号：`camera-test`（摄像机账号）、`target-a` / `target-b`（目标玩家）、`operator-test`（管理员测试账号）。
- `camera-test` 不授予 OP；分别记录原版观察机制和 CameraOperator 所需权限。
- 使用可录屏的 Minecraft Java 客户端作为摄像机画面观察端。所有结果记录 Minecraft 版本、Paper 构建号、Java 版本、插件版本和权限配置。

## A. 第一人称观察（P0，先测，不依赖 CameraOperator）

### A1. 原版机制基线

Java Edition `/spectate` 命令允许 Spectator 玩家观察实体；目标为玩家时，默认视角为目标玩家的第一人称视角。若观察者与目标相距较远，命令会采用摄像机跟随模式，而不是默认第一人称视角。命令参数形式为：

- `/spectate <target>`：命令执行者开始观察目标。
- `/spectate <target> <player>`：指定哪个在线玩家作为观察者。
- `/spectate`：停止观察。

命令资料标注权限等级 2；Java 专服中普通玩家默认没有该权限，通常只有 OP/高权限命令源可以执行。**不要为了测试而给 `camera-test` OP。** 由隔离服控制台执行指定观察者形式，验证服务端能否把视角切换应用到非 OP 的摄像机账号；程序化调用入口留到 C 项验证。

### A2. 测试步骤

1. 让 `camera-test` 进入 Spectator 模式：控制台执行 `/gamemode spectator camera-test`。
2. 将 `camera-test` 传送到 `target-a` 附近：控制台执行 `/tp camera-test target-a`。先从近距离开始，避免距离机制直接切换成跟随镜头。
3. 控制台执行 `/spectate target-a camera-test`，录屏确认画面是否为 `target-a` 的真实第一人称视角，而非第三人称跟随。
4. 让 `target-a` 连续转动视角、移动、跳跃；确认观察画面同步方向和位置。
5. 以逐步增加距离的方式重复测试（例如 0、4、8、16、32 格，记录实际切换点；这些是测试采样点，不代表游戏阈值），确认何时退化为跟随镜头。
6. 测试退出：让 `camera-test` 在客户端按潜行键（默认 Shift）；另由控制台尝试 `/execute as camera-test run spectate`，记录是否能恢复自身视角。
7. 测试目标死亡/重生、目标离线/重新加入、目标跨维度；对照测试 `target-b`，排除只对单个玩家或单一场景有效。

### A3. 通过标准

- **必须**能稳定呈现目标玩家的第一人称视角；第三人称跟随不能算通过。
- 目标转向、移动时画面同步，无持续黑屏、卡死或错误目标。
- 能明确退出观察并恢复摄像机账号自身视角。
- 目标离线、死亡/重生、跨维度时不残留错误观察状态；失败时可安全退出。
- 明确记录观察者与目标距离对视角模式的影响，并形成可执行的定位/切换策略。
- 不要求摄像机账号拥有 OP。原版 `/spectate` 需要权限等级 2，预期由控制台/高权限服务端桥接主体调用；必须记录这项集成权限需求，不得把 OP 授予摄像机账号作为解决方案。

若 A 项无法通过，首版技术路线不得判定通过；再单独评估客户端侧方案，不在本轮直接开发 Fabric 模组。

## B. 预设镜头（P0）

在同一隔离服安装 CameraOperator 2.1.1，先确认 Paper 26.2 + Java 25 能正常启动，再执行最小镜头测试：

1. 创建一个固定机位，切换到该机位，验证位置、朝向和重启后的持久化。
2. 创建一条起点/终点滑轨，播放一次，验证时长、插值、方向和结束状态。
3. 执行 `/cam camera <player>`，核实它究竟是“指定摄像机操作员/控制者”还是“让摄像机跟随目标玩家”，不得按命令名称推断语义。
4. 验证 `/cam play <name>`、`/cam live on <mode>` 与 `/cam live off` 的实际效果；只保留首版预设镜头真正需要的命令。
5. 测试目标玩家离线、跨维度、插件重启和 Paper 重启后的状态。

**通过标准：** 固定机位、预设路径可重复播放；玩家跟随语义明确且可稳定工作；镜头切换不会让客户端卡死或留下不可恢复状态。首版不要求观众任意自由飞行。

## C. 程序化控制（P0）

目标不是现在设计完整远程协议，而是回答一个具体问题：OrzMC Live 的受信任控制组件能否在不暴露 RCON/控制台、不授予摄像机账号 OP 的情况下，调用 A、B 中通过验证的能力。

按以下顺序检查：

1. 插件是否提供公开 Java API、Bukkit Service、事件或受支持的集成入口。
2. 若无公开 API，检查是否能由本地受信任桥接插件调用有限白名单命令；逐项确认权限、参数和结果反馈。
3. 不允许浏览器直接调用命令，不允许任意命令字符串，不允许把 RCON 暴露到公网。
4. 对固定机位切换、路径播放、玩家跟随、停止/复位分别记录调用方式、成功/失败反馈、超时表现。
5. 重复调用同一动作、目标离线、命令参数无效、插件重启时，确认状态不会失控。

**通过标准：** 至少存在一种可维护、受权限约束、有明确结果反馈的程序化调用方式。若只能依赖人工输入命令，程序化控制项判定不通过。

## 隔离测试执行前置条件

P0 自动化测试框架采用候选方案 [隔离测试框架评估与 CI 方案](isolated-test-harness.md)。执行顺序为：

1. T0：在 GitHub Actions 中验证 Paper 26.2 + Java 25、两个离线客户端、命令通道、日志与截图 artifact。
2. T1：T0 通过后，再自动化执行本节 A 项步骤；第一人称画面必须由人工检查截图/录屏，不能仅凭 CI 绿色判定通过。
3. T2：A 项通过并经用户确认后，才评估是否将测试框架扩展到 CameraOperator 和程序化控制。

当前 `Camera P0 Integration Test` 工作流已覆盖 T0 + T1 原版 `/spectate`，不安装 CameraOperator，也不连接生产环境。Run #26 已成功，且已人工检查截图，确认目标视角跟随与 Shift 退出后脱离目标。现有 Design Docs Validation 工作流只做 Markdown 与本地链接静态检查。T2 尚未启动：CameraOperator 2.1.1 的上游 GitHub 仓库没有可下载 JAR / GitHub Release，必须先从 Spigot 官方资源页取得原始 JAR，并校验 SHA-256 后，才能加入隔离测试。

## 结果记录模板

| 项目 | 结果 |
|---|---|
| Paper 构建 / Java 版本 | 待测 |
| CameraOperator 版本与文件校验值 | 待测 |
| 第一人称真实视角 | PASS / FAIL / BLOCKED |
| 远距离观察行为 | 待测 |
| 目标移动/转向同步 | PASS / FAIL / BLOCKED |
| 死亡/重生、离线、跨维度恢复 | PASS / FAIL / BLOCKED |
| 固定机位 | PASS / FAIL / BLOCKED |
| 预设路径播放 | PASS / FAIL / BLOCKED |
| 玩家跟随语义 | PASS / FAIL / BLOCKED |
| 无 OP 最小权限 | PASS / FAIL / BLOCKED |
| 程序化调用入口与结果反馈 | PASS / FAIL / BLOCKED |
| 日志、录屏或复现步骤 | 待补充 |
| 总体结论 | NEEDS TEST |

## 本轮决策规则

- 第一人称观察是首版硬门槛，失败即不能批准当前摄像机路线。
- 预设机位/路径/玩家跟随是首版镜头范围；自由飞行不属于本轮。
- CameraOperator 的功能列表和版本声明不等于 OrzMC 环境实测通过。
- 先完成 A，再完成 B，最后完成 C；不要并行扩展到其他子系统。
- 本文档只定义验证，不授权实现、部署或生产环境变更。

## 资料

- Minecraft Wiki：[/spectate 命令](https://minecraft.wiki/w/Commands/spectate)
- CameraOperator 2.1.1：[Spigot 资源页](https://www.spigotmc.org/resources/cameraoperator.139440/)
- 上游记录：[acorik/MultiCamStreamMC](https://github.com/acorik/MultiCamStreamMC)


## 2026-12-04 T1 结果与 T2 前置阻塞

### T1：PASS（原版机制基线）

- GitHub Actions Run #26：[47354165230](https://github.com/OrzMC/OrzMCLive/actions/runs/47354165230)。
- Paper 26.2 / Java 25；隔离环境中的两个离线客户端均成功加入。
- 目标玩家转向后，观察者画面与目标第一人称画面高度一致。
- 观察者按 Shift 后，再将目标传送到远处；退出后的观察者截图保持独立视角，证明不再跟随目标。
- 该 PASS 仅针对原版 `/spectate` 的观察/退出基线，不代表 CameraOperator 已通过。

### T2：BLOCKED（等待可信二进制）

- 候选：CameraOperator 2.1.1，Spigot 页面声明支持 Paper 26.2。
- 上游记录的 SHA-256：`891d6334b2366a70a8e3fb9144c3682f80a6fccd931d26b1fa2778100009577f`。
- 上游 GitHub 仓库目前没有 JAR 文件或 GitHub Release；Spigot 页面提供官方 Download Now 入口。
- 未取得并核验原始 JAR 前，不执行安装、不编写依赖该插件命令的自动化断言，也不从第三方镜像获取二进制。
- 取得文件后先核对 SHA-256，再在独立 Paper 26.2 + Java 25 runner 上执行启动、权限、命令、镜头行为和卸载/恢复测试。
