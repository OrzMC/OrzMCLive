# 隔离测试框架评估与 CI 方案

更新日期：2026-12-05  
状态：T0 PASS；T1 PASS（原版 `/spectate` 基线）；T2 进行中（JAR 哈希校验 PASS；Paper 26.2 已加载 CameraOperator 2.1.1；前三轮命令 smoke 的失败来自断言设计/客户端权限状态切换问题，现改为独立 OP 与非 OP 客户端验证）

## 1. 目标

为 OrzMC Live 摄像机 P0 验证建立可重复、可审计、与生产环境隔离的测试环境。GitHub Actions 启动临时 Paper 服务端和真实 Java 客户端、执行有限测试步骤、收集日志与截图。它不替代人工检查第一人称画面，也不构成生产部署流程。

本方案分三步：T0 验证测试基础设施；T1 验证原版 `/spectate`；T2 在取得并校验 CameraOperator 原始 JAR 后验证插件加载与命令路径。T0 + T1 已在隔离 GitHub Actions 中完成；T2 已启动独立测试。

## 2. 测试框架：fukurou

上游：[morinoparty/fukurou](https://github.com/morinoparty/fukurou)

截至本次核对，上游 README 和 usage 文档说明，fukurou 可以：

- 启动 Paper 服务端和多个 vanilla Minecraft Java 客户端。
- 通过 PortableMC 获取客户端，在 Linux x86_64 环境下使用 Xvfb 和 xdotool 驱动键盘。
- 通过 Job 内部 RCON 执行服务端控制台命令。
- 等待日志、执行客户端截图并收集服务端/客户端日志与崩溃报告。
- 将结果目录上传为 GitHub Actions artifact；生成机器可读的 `result.json`。
- 仅支持 Paper 服务端，客户端输入是键盘操作，不提供鼠标输入，也不自动比较截图像素。

本仓库集成固定到 fukurou 发布提交 `d2834e454bd6541db83bb646465f3ef565b0675c`（上游发布说明为 2.2.1），避免在测试基线上使用浮动的 `@v2` 引用。该固定版本及 Paper 26.2 的兼容性仍须通过 T0 实跑确认。

注意：fukurou 的 Python GitHub Action 是 `morinoparty/fukurou@<commit-sha>`。`morinoparty/fukurou/setup` 是给 Kotlin/JUnit 工作流安装系统依赖和缓存用的，不是本项目当前选择的 Python runner。

## 3. 兼容性与限制

| 项目 | 当前判断 | 必须验证/注意 |
|---|---|---|
| Paper | fukurou 仅支持 Paper | 固定 Minecraft 26.2，使用 Paper stable channel |
| Java | fukurou 可自动选择服务端 Java | 工作流显式指定 Java 25 |
| 客户端 | 上游声明支持 Minecraft 1.20+ | T0 使用与服务端相同的 26.2 客户端版本 |
| 操作系统 | Linux x86_64 | 使用 ubuntu-24.04 |
| 登录 | 服务端 offline-mode | 不需要 Microsoft 登录；只允许隔离测试 |
| 输入 | 键盘输入 | 不假设支持鼠标或任意 GUI 自动化 |
| 截图 | 保存客户端截图 | 不自动视觉比对；第一人称结果仍需人工检查 |
| 插件状态 | 可启动 Paper 并加载插件 | 不会自动重置插件内部状态；T0 不安装任何插件 |
| 资源消耗 | 双客户端软件渲染开销较高 | 串行单 Job，设置超时，记录运行耗时 |

**兼容性原则：** 在 T0 成功之前，不把 fukurou 视为已通过 OrzMC 环境验证；不从上游支持 Paper 的声明推断 Paper 26.2 已兼容。

## 4. T0 拓扑与边界

GitHub Actions（ubuntu-24.04）→ fukurou → 临时 Paper 26.2 服务端（Java 25、offline-mode、Job 内部 RCON）+ 两个 vanilla 客户端（`camera-test`、`target-a`）。

- `camera-test` 和 `target-a` 都是离线测试客户端；T0 不赋予任何玩家 OP。
- RCON 仅由 fukurou 在当前 Job 内部使用，不开放公网、不写入仓库、不作为产品架构接口。
- T0 不执行 `/spectate`，不安装 CameraOperator，不加载 OrzMC 生产插件。
- 每次运行使用 GitHub-hosted 临时 runner；Job 结束后环境销毁。
- 不配置生产服务器地址、域名、凭据或其他连接信息。

## 5. 阶段定义

### T0 — 双客户端 Smoke Test

目的：验证测试基础设施，而不是验证摄像机能力。

1. 在 `ubuntu-24.04` 使用固定版本的 fukurou Action。
2. 启动 Paper 26.2，显式使用 Java 25。
3. 启动 `camera_test` 和 `target_a` 两个离线客户端。
4. 通过 RCON 执行无副作用的 `list` 和测试标记 `say` 命令。
5. 对两个客户端分别截图。
6. 上传 fukurou 输出目录，保留 `result.json`、服务端/客户端日志、截图和崩溃报告。

通过标准：fukurou 场景成功；两个客户端成功进入测试服并完成截图；命令步骤没有返回错误；artifact 存在且包含结果、日志和两张截图。任一项失败，先修正兼容性，不进入 T1。

### T1 — 原版第一人称观察（P0-A）

T0 通过后，才执行 [P0 摄像机核心能力验证方案](camera-p0-validation.md) 中 A 项：

- 确认 `camera-test` 非 OP，目标玩家在线。
- 通过隔离服控制台执行 Spectator 模式、传送和指定观察者的 `/spectate` 命令。
- 驱动目标玩家转向、移动、跳跃，保存摄像机客户端截图/录屏。
- 覆盖退出观察、死亡/重生、离线/重连、跨维度和距离变化。

CI 可自动断言命令步骤、客户端运行、日志和截图文件存在；但不能仅凭截图存在判定画面为第一人称。必须由人检查截图/录屏和目标移动前后视角。

### T2 — CameraOperator / 程序化控制

T1 已通过。T2 使用独立 Paper 26.2 + Java 25 runner 和仓库内的 CameraOperator 2.1.1 原始 JAR。JAR SHA-256 `891d6334b2366a70a8e3fb9144c3682f80a6fccd931d26b1fa2778100009577f` 已在 CI 中校验通过。Run #3、#4、#5 均确认 Paper 26.2 build 135 成功加载插件，`/version CameraOperator` 返回 2.1.1。前两轮的失败是 fukurou 服务端日志窗口不包含插件启动输出；Run #5 则因非 OP 客户端日志没有出现英文 permission 文案而失败。实际客户端日志记录为 vanilla 的 `Unknown or incomplete command`，表明非 OP 命令被隐藏/拒绝；同时，原场景先 deop 再 op 同一客户端，存在客户端命令树状态未同步的问题。当前修订让 `camera_test` 从登录开始保持 OP，`target_a` 保持非 OP，分别验证帮助输出与命令不可用响应。待下一轮隔离测试验证。即使命令 smoke 通过，也不代表已验证第一人称视角、固定机位、路径播放、玩家跟随或程序化控制。

## 6. GitHub Actions 工作流约束

- 工作流：`.github/workflows/camera-p0-integration-test.yml`。
- 触发：`workflow_dispatch`；另允许专用分支 `design/camera-p0-validation-rebased` 上仅 `.github/test-trigger/camera-p0.json` 的 push 触发。该专用触发文件用于在无 workflow-dispatch connector 接口时启动已授权的隔离测试；不监听其他文件 push。
- 权限：`contents: read`，无仓库写权限。
- Runner：`ubuntu-24.04`；单 Job；设置超时。
- Minecraft：26.2；Paper stable；Java 25。
- fukurou：固定完整 commit SHA，不使用浮动 tag。
- EULA：工作流显式设置 `accept-eula: "true"`，表示用户授权接受 Minecraft EULA；此工作流启动的是一次性隔离测试服。
- 凭据：不需要 Microsoft 账号；RCON 密码由 fukurou 在 Job 内部管理。
- 产物：fukurou 默认上传结果 artifact；设置 7 天保留期。
- 安全：不连接生产服，不使用生产凭据，不开放公网 RCON。

## 7. 安全边界

- 仅使用临时隔离服和测试账号；禁止连接 OrzMC 生产服务器。
- T0 不安装插件、不执行 /spectate、不验证摄像机能力。
- RCON 只用于当前 GitHub Actions Job 内部的隔离服。
- 不在日志、截图或 artifacts 中输出秘密信息。
- offline-mode 仅用于隔离测试，不能推断正式环境身份认证方案。
- 本方案不授权实现插件、Backend、Web、摄像机客户端或生产部署。

## 8. 验收状态

| 阶段 | 验收证据 | 状态 |
|---|---|---|
| 文档静态 CI | 文档结构、代码围栏、本地链接检查 | 已有历史成功记录 |
| T0 Smoke Test | Actions Run #26、Paper/客户端日志、截图 artifact、版本清单 | PASS |
| T1 第一人称 | Actions Run #26、截图 artifact 与人工视觉检查 | PASS（原版 `/spectate` 基线；不代表 CameraOperator 通过） |
| T2 CameraOperator Smoke | JAR SHA-256；Paper 26.2 插件加载；版本命令；OP/非 OP 命令截图 | IN PROGRESS（Run #3/#4：启动日志断言不适用；Run #5：客户端响应断言未匹配，现修正权限测试拓扑） |
| T3 程序化控制 | 独立批准后定义 | NOT IN SCOPE |

CI 绿色只证明当前自动化步骤完成，不自动代表第一人称画面验收通过。Run #26 已完成人工截图检查：目标转向后观察者视角同步；Shift 退出后移动目标，观察者不再跟随。此结论仅适用于原版 `/spectate`。

## 9. 参考

- [fukurou 上游 README](https://github.com/morinoparty/fukurou)
- [fukurou Action 输入与产物说明](https://github.com/morinoparty/fukurou/blob/main/docs/usage.md)
- [OrzMC Live P0 摄像机核心能力验证方案](camera-p0-validation.md)
