# 隔离测试框架评估与 CI 方案

更新日期：2026-12-03  
状态：候选方案，待兼容性 Smoke Test（DESIGN ONLY）

## 1. 目标

为 OrzMC Live 的摄像机 P0 验证建立可重复、可审计、与生产环境隔离的测试环境。GitHub Actions 负责启动临时 Paper 服务端和真实 Java 客户端、执行测试步骤、收集日志与截图；它不替代人工检查第一人称画面，也不构成生产部署流程。

本方案当前只服务于 P0 的 A 阶段（原版 /spectate）。A 阶段通过后，才考虑将同一测试框架用于 B（CameraOperator）和 C（程序化控制入口）。

## 2. 候选框架：fukurou

候选项目：[morinoparty/fukurou](https://github.com/morinoparty/fukurou)

上游 README 描述的能力包括：
- 启动 Paper 服务端和多个 vanilla Minecraft Java 客户端。
- 使用 PortableMC 获取/启动客户端；在 Linux CI 环境中通过 Xvfb 和 xdotool 驱动客户端键盘输入。
- 通过 RCON 执行服务端控制台命令。
- 等待日志、检查日志断言、执行客户端聊天/键盘步骤并保存截图。
- 收集服务端日志、客户端日志和崩溃报告；可将测试产物上传为 GitHub Actions artifacts。
- 提供 GitHub Actions setup action：morinoparty/fukurou/setup@v2。
- 项目声明 MIT 许可证。

这些是上游公开文档描述，不代表已经在 OrzMC 的目标环境验证成功。使用前需复核上游版本、许可证文件、Action 固定版本/提交 SHA、输入参数和实际产物路径。

## 3. 兼容性与限制

| 项目 | 当前判断 | 必须验证/注意 |
|---|---|---|
| Paper 服务端 | 上游声明支持 Paper | 先验证 Paper 26.2 构建能启动 |
| Java | 上游示例涉及 Java 25 | 在 CI 中显式使用 Java 25 |
| Minecraft 客户端 | 上游声明支持 1.20+ | 选定与 Paper 26.2 匹配的客户端版本 |
| 操作系统 | Linux x86_64 工作流适用 | 先用 ubuntu-24.04 做 Smoke Test |
| 登录 | 可使用 offline-mode 客户端 | 测试服必须为离线模式；不可连接生产服 |
| 输入 | 文档描述键盘驱动 | 不应假设支持鼠标输入或任意 GUI 操作 |
| 截图 | 能保存客户端截图 | 不等于具备可靠的自动视觉断言；第一人称结果仍需人工查看 |
| 插件状态 | 能启动 Paper 并运行插件 | 不会自动重置插件内部状态，需每个场景使用全新服务端或明确清理 |
| 资源消耗 | 虚拟显示和多个客户端开销较高 | 先跑最小双客户端场景，记录耗时和资源情况 |

**兼容性原则：** 在 Smoke Test 成功之前，不把 fukurou 视为已选定或可用的测试基础设施；不因上游示例使用 Paper 26.3 就推断 Paper 26.2 一定兼容。

## 4. A 阶段最小测试拓扑

拓扑：GitHub Actions（ubuntu-24.04）→ fukurou runner → 临时 Paper 26.2 服务端（Java 25、offline-mode、Job 内部 RCON）+ 两个 Minecraft Java 客户端（camera-test、target-a）。

- camera-test：摄像机观察客户端，不授予 OP。
- target-a：被观察玩家客户端。
- 服务端通过 RCON/控制台命令执行高权限测试步骤；RCON 只在 Job 内部使用，不开放公网，不写入仓库，不作为产品架构接口。
- 首轮只测试原版机制，不安装 CameraOperator，也不加载 OrzMC 生产插件。
- 使用一次性工作目录和临时服务端；Job 结束后销毁环境。

## 5. 分阶段执行计划

### T0 — 框架 Smoke Test（先决条件）

目的：证明 CI 能可靠启动测试基础设施，而非验证摄像机功能。

1. 固定 fukurou Action 到经审查的版本或完整 commit SHA，不长期依赖浮动引用。
2. 在 ubuntu-24.04 安装 Java 25，并按上游文档安装/初始化 fukurou。
3. 启动指定 Paper 26.2 构建，确认服务端完成启动并监听本地端口。
4. 接入两个离线客户端，确认两者成功加入并出现在服务端日志中。
5. 执行一条无副作用控制台命令，确认命令执行与结果收集链路可用。
6. 保存服务端日志、客户端日志、版本信息和一张客户端截图为 Actions artifact。

通过标准：服务端和两个客户端可重复启动；无崩溃；产物可下载；测试 Job 不访问生产环境。任一项失败，先修正兼容性或评估替代方案，不进入 T1。

### T1 — 原版第一人称观察验证（P0-A）

Smoke Test 通过后，按 [P0 摄像机核心能力验证方案](camera-p0-validation.md) 执行：

1. 确认 camera-test 非 OP，target-a 在线。
2. 由隔离服控制台执行 Spectator 模式、传送和指定观察者的 /spectate 命令。
3. 驱动 target-a 转向、移动、跳跃；保存 camera-test 客户端截图和日志。
4. 执行退出观察测试；再覆盖死亡/重生、离线/重连和跨维度场景。
5. 对不同距离采样并记录实际视角表现，不把采样点误写成游戏的固定距离阈值。

自动断言适合检查：服务端启动、客户端加入、命令执行、关键日志、客户端崩溃/退出、截图文件存在。自动化不能单独证明截图内容是真正第一人称；必须由人检查截图/录屏，必要时结合交互前后画面确认视角跟随行为。

### T2 — B/C 阶段（暂不纳入本次 CI）

只有 T1 通过并经用户确认后，才设计 CameraOperator 插件测试与程序化控制入口测试。届时单独审查插件来源、JAR 校验值、依赖、权限模型和测试步骤。不得在当前工作流中自动下载不受审查的插件或执行任意命令。

## 6. GitHub Actions 工作流设计要求

未来新增的集成测试工作流应与现有 Design Docs Validation 分开：

- 建议名称：Camera P0 Integration Test。
- 触发：先仅允许手动 workflow_dispatch；Smoke Test 稳定后再评估 PR 触发。
- 权限：默认最小权限；无须仓库写权限。
- 运行环境：ubuntu-24.04，Java 25。
- 隔离：每个 Job 创建全新临时目录和全新 Paper 世界；不连接生产服务器、生产数据库或生产域名。
- 网络：仅访问获取测试依赖所必需的公开资源；不开放入站公网端口。
- 凭据：不需要 Microsoft 登录凭据；RCON 密码仅运行时生成并注入，不输出到日志、不保存为 artifact。
- 版本固定：Paper 构建、Minecraft 客户端版本、fukurou Action、Java 版本均显式记录；Action 应固定到完整 SHA。
- 产物：服务端日志、客户端日志、崩溃报告、截图、版本清单、测试摘要；设置合理保留期限。
- 失败处理：即使测试失败也尽可能上传诊断产物；不得把上传失败掩盖为测试通过。
- 成本控制：先串行运行双客户端最小场景；评估耗时后再决定是否增加矩阵或并发。

**重要：** 当前仓库中的 Design Docs Validation 仍然只是文档静态检查。本文描述的是未来集成测试工作流的设计，不表示该工作流已经创建或运行。

## 7. 安全边界

- 仅使用临时隔离服和测试账号；禁止连接 OrzMC 生产服务器。
- camera-test 不授予 OP。高权限命令由隔离服控制台/RCON 测试通道执行。
- RCON 不暴露公网、不复用生产密码、不作为浏览器或产品控制接口。
- 不在日志、截图或 artifacts 中输出秘密信息。
- offline-mode 仅用于隔离测试；不能据此推断正式环境的身份认证与权限方案。
- 本方案不授权实现插件、Backend、Web、摄像机客户端或部署流程。

## 8. 验收与决策

| 阶段 | 验收证据 | 当前状态 |
|---|---|---|
| T0 Smoke Test | Actions 成功记录、服务端/客户端日志、截图 artifact、版本清单 | NOT RUN |
| T1 第一人称 | 可复现步骤、截图/录屏、权限核验、异常场景记录 | BLOCKED BY T0 |
| T2 CameraOperator | 独立批准后再定义 | NOT IN SCOPE |
| T3 程序化控制 | 独立批准后再定义 | NOT IN SCOPE |

只有 T0 成功，才能开始 T1 自动化；只有 T1 的人工画面验收通过，才能认为原版第一人称路线通过。CI 绿色只证明工作流步骤完成，不自动代表产品能力验收通过。

## 9. 参考

- [fukurou 上游仓库与 README](https://github.com/morinoparty/fukurou)
- [OrzMC Live P0 摄像机核心能力验证方案](camera-p0-validation.md)
