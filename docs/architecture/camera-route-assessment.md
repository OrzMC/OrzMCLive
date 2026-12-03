# 摄像机技术路线评估（P0）

更新日期：2026-12-03  
状态：调查中（NEEDS TEST），未批准进入实现。

## 产品需求基线（用户已确认）

- **第一人称观察：首版必须能力。** 不可用第三人称跟随替代。
- **预设镜头：足以满足首版。** 首版聚焦固定机位、预设路径和玩家跟随。
- **自由飞行：产品需要，但不作为首版交付门槛。** 不纳入本轮核心验证。

## 当前结论摘要

**不应立即锁定“必须自研独立客户端摄像机”。** CameraOperator 2.1.1 是 Spigot/Paper 服务端插件候选，资源页列出固定机位、滑轨、平滑移动、项目槽位和 LIVE 摄影模式，并声明测试版本包含 Minecraft 26.1、26.2、26.3。

但它目前仍只是候选，不是已选型：没有在 OrzMC Paper 26.2 + Java 25 环境实测；公开资料没有证明存在稳定的外部 API、事件接口或受支持的程序化控制契约；命令 `/cam camera <player|clear>` 的具体语义、视角实现和权限要求仍待验证。

## 候选路线比较

| 路线 | 说明 | 优势 | 主要风险/未知 | 当前判断 |
|---|---|---|---|---|
| A. Paper 摄像机插件 | 以 CameraOperator 为首要候选，摄像机账号仍连接游戏服 | 无需维护额外客户端模组；固定机位、滑轨、LIVE 模式已公开列出 | 外部 API/命令集成、自动跟随、账号权限、摄像机视角机制、Paper 26.2 实际稳定性未知 | **优先验证** |
| B. 原版 Spectator 客户端 + 自研控制适配 | 独立账号使用原版客户端，控制跟随目标、传送和观察模式 | 尽量减少客户端模组依赖；与服务端权限模型较容易分离 | 原版 Spectator 并不等于完整自由摄像机；自由飞行、平滑轨迹、FOV、第一人称控制能力有限或不具备 | 备用基线 |
| C. Fabric 客户端模组 | 摄像机客户端加载 Fabric 模组，增加自由视角/镜头能力 | 客户端画面控制能力更强，适合复杂镜头 | 客户端版本与模组维护负担；必须与服务端插件分清；不能把 Fabric 模组装到 Paper | 能力缺口时再选 |
| D. 自研渲染客户端 | 自己实现 Minecraft 渲染/客户端控制 | 理论上自由度最高 | 成本、兼容性和长期维护风险最大 | 不纳入第一阶段 |

## CameraOperator 当前证据

- 产品页：[CameraOperator 2.1.1](https://www.spigotmc.org/resources/cameraoperator.139440/)
- 上游仓库：[acorik/MultiCamStreamMC](https://github.com/acorik/MultiCamStreamMC)
- 资源页显示 Native Major MC Version 为 1.21，测试版本列表包含 1.20、1.20.6、1.21、26.1、26.2、26.3。版本列表是发布者声明，不是 OrzMC 环境的实测结果。
- 资源页列出的功能包括固定摄像机位置、摄像机操作模式、玩家到摄像机控制、最多 9 个槽位的项目、滑轨、平滑移动、镜头播放、LIVE handheld/stabilized/cinematic 模式。
- 公布命令包括 `/cam add`、`/cam operator`、`/cam camera <player|clear>`、`/cam slider`、`/cam play`、`/cam live` 和项目管理命令。
- Spigot 资源页声明 MIT 许可证。
- 上游 GitHub README 明确称仓库为 plugin-only，不包含 Fabric 模组；仓库记录若干 JAR 版本与 SHA-256，并说明文档基于所提供的插件构建产物，不保证重建源码与原始源码一致。仓库页面显示无 GitHub Release、无 Tags。
- 该仓库 README 也列出 CameraAnimations companion plugin；目前没有证据证明 CameraAnimations 是 OrzMC Live 必需依赖，不纳入首轮依赖。
- **没有发现受支持的公开 Java API / Bukkit 服务 / 事件或远程控制协议。** 这只是当前公开资料未能证明，不等于断言插件内部不存在 API。
- 特别注意：搜索结果中存在另一个同名 Unity CameraOperator 项目，与 Minecraft 插件无关，不应混淆。

## 能力矩阵

| 能力 | 产品需要 | 当前证据 | 验证要求 |
|---|---|---|---|
| Paper 26.2 启动 | 必须 | 发布者列出 26.2 测试版本 | OrzMC 隔离测试服实测，无异常栈 |
| Java 25 | 必须 | 未明确 | 实际启动和长时间运行 |
| 摄像机账号不需要 OP | 必须 | 未确认 | 最小权限组实测全部功能 |
| 固定机位 | 必须 | 产品页列出 | 创建、切换、重启后持久化 |
| 平滑路径/滑轨 | 第一阶段期望 | 产品页列出 | 轨迹精度、帧率、维度限制 |
| 跟随在线玩家 | 必须 | 有 camera player 命令，语义需核实 | 跟随、玩家离线、跨维度 |
| 第一人称观察 | **首版必须** | 原版 `/spectate` 有目标玩家视角机制；距离可能退化为跟随视角 | 按 [P0 验证方案](camera-p0-validation.md) 实测真实第一人称、距离、恢复行为 |
| 自由飞行/自由视角 | 后续版本 | LIVE 模式存在，控制机制未明 | 本轮不验证，不阻塞首版 |
| 外部 API/程序化控制 | 必须 | 未找到公开 API 证据 | 插件 API、事件、命令执行边界 |
| 自动摄影状态机 | 必须 | 未确认 | 安全切换自动/人工模式 |
| 多用户控制仲裁 | Backend 负责 | 插件本身不等于仲裁服务 | 只允许 Backend 授权控制 |
| 崩溃/重启恢复 | 必须 | 未确认 | 插件、Paper、摄像机账号重连 |
| 画面输出给 OBS | 必须 | 需由 Minecraft 客户端/视角链路提供 | 验证 OBS 捕获路径和稳定性 |

## P0 验证顺序

按 [P0 摄像机核心能力验证方案](camera-p0-validation.md) 执行，严格顺序为：

1. 原版 `/spectate` 第一人称观察基线（首版硬门槛）。
2. CameraOperator 固定机位、预设路径和玩家跟随。
3. 受限程序化控制入口与权限边界。

不将自由飞行、直播推流或其他子系统混入本轮。

## 与 OrzMC Live 的集成原则

无论最终选哪条路线，Backend 都是控制权唯一仲裁者。Camera Adapter 抽象能力，底层可适配 CameraOperator、原版 Spectator 控制或 Fabric 客户端。浏览器不得直接执行 `/cam` 命令、访问 RCON 或连接服务端控制台。

控制请求应被转换为有限意图，例如 `setPreset`、`followPlayer`、`startPath`、`stopCamera`、`reset`。这些是 OrzMC Live 的候选抽象，不代表 CameraOperator 已实现或支持对应 API。

## 待用户评审

- 原版 `/spectate` 与 CameraOperator 在 Paper 26.2 + Java 25 隔离环境中的实测结果。
- 若原版第一人称观察因权限或距离限制无法满足，是否批准进一步评估客户端侧方案。
