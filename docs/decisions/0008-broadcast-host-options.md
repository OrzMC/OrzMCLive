# ADR-0008：直播运行载体选择（托管 runner / self-hosted runner / 自有机器）

- Status: PROPOSED（推荐：验证用托管 runner，生产用自有机器；如需 Actions 编排则用受限 self-hosted）
- Date: 2026-12-11
- Owners: OrzMC
- 关联：[ADR-0006](0006-capture-and-push-route.md)、[无人值守运行手册](../operations/unattended-broadcast-runbook.md)

## Context

用户提问：能否直接使用 **GitHub Actions 托管的公共 runner** 当作"直播机"，省掉一台自有设备？

已确认的需求：**三平台（Windows / Linux / macOS）都必须支持**，且**必须带游戏声音**。
音频来源在三平台不同（Windows dshow 设备 / Linux pulse monitor / macOS avfoundation），
实现与配置见运行手册第 11 节；托管 runner 无音频设备，因此真实声音只能在直播机验证。

已知事实：

- P0 的隔离测试已经在 GitHub 托管 runner 上用 **Xvfb + Mesa 软件渲染**跑起过真实的 Java 版 Minecraft 客户端与 Paper 服务器（fukurou harness）。
- L3 冒烟也已经在托管 runner 上完成：测试图案 60.27s（Run #48746316409）、Linux `x11grab` 屏幕捕获 60.0s（Run #48749522082），均推流到 YouTube 成功。

也就是说"能不能跑起来"已经回答：**能**。真正的问题是"能不能长期当作直播机"。

## 硬约束（托管 runner）

| 约束 | 影响 |
|---|---|
| 每个 job 最长 **6 小时** | 无法覆盖 72h 长稳；直播本身可以每小时重启一次，但会反复断流 |
| 每次运行是**全新虚拟机**，结束即销毁 | 没有持久化磁盘；Minecraft 客户端、OBS/ffmpeg 每次都要重新下载安装；日志只能靠 artifact |
| **没有 GPU** | Minecraft 只能软件渲染（llvmpipe）；720p30 可能只有 10–20 fps，画质与 CPU 成本都差 |
| **没有音频设备** | 需要 `--audio none` 或 pulseaudio null sink；游戏声音需要额外方案 |
| **公共仓库的 runner 无状态且随时可能排队** | 开播时间不可控（排队几分钟到几十分钟），不适合"按时开播" |
| **ToS 风险** | GitHub 明确 Actions 不得用于与项目构建/测试/部署无关的持续负载；24/7 直播托管属于高风险用法，可能导致账号受限 |
| 数据中心出口 IP | 推流可用，但与家宽相比更容易触发平台风控（本次测试未见问题） |
| 账号凭据 | 正版 Minecraft 登录需要在 runner 内注入账号，属于高敏感操作；离线模式又只能连 offline-mode 服务器 |

结论：**托管 runner 适合做验证与回归，不适合做生产直播机。**

## Options

### A. 托管 runner（当前用于验证）

- 用途：链路验证、回归、Demo 推流。
- 优点：零自有硬件；已验证可用（L3 PASS）。
- 缺点：上述全部硬约束；不适合长期开播。

### B. self-hosted runner（自有硬件 + Actions 编排）

在自己机器（或云主机）上注册 GitHub self-hosted runner，用 `runs-on: self-hosted` 触发。

- 优点：**没有 6 小时限制**；可用本机 GPU 与音频；仍保留 Actions 的日志、artifact、手动触发与审批；开机自启由 runner 服务负责。
- 缺点/风险：
  - **公开仓库 + self-hosted runner 是已知高危组合**：fork PR 若被允许触发 workflow，等于在自家机器上执行任意代码（RCE）。必须限制为仅 `workflow_dispatch`/受保护分支触发，并禁用 fork PR 使用该 runner。
  - 需要仓库管理员权限修改 runner 注册与 workflow 触发策略（本次未授权）。
  - 机器仍需有人维护（系统更新、磁盘、网络）。

### C. 受控机器直接运行（推荐用于生产；不必是自有实物设备）

一台常开、长期可控的机器（闲置 PC / 小主机 / 云主机 / 云桌面），systemd（Linux）或 NSSM（Windows）托管。
所有权形式不限，硬指标见 [ADR-0009](0009-credentials-and-host-boundaries.md)：

```
Minecraft 客户端（摄像机账号）
  └── supervisor（node streaming/broadcast/src/cli.js --supervise）
        └── ffmpeg --capture window|desktop → YouTube RTMPS
```

- 优点：时长不受限、可 GPU 加速、音频可控、开播时间可控、不依赖 CI 配额、无 ToS 风险。
- 缺点：需要一台机器与一次安装；需要人工做初始配置。

## Decision

待用户确认。推荐组合：

1. **验证阶段继续用托管 runner**（不需要任何自有硬件；L3 已完成）。
2. **生产无人值守用方案 C（自有机器）**；Windows 优先（`gdigrab` 抓 Minecraft 窗口最简单），Linux 次选（`x11grab` + Xvfb/真实 X），macOS 第三（`avfoundation`）。
3. 只有在"希望用 Actions 做编排与审计"时才引入方案 B，并且必须同时满足：
   - 该 runner **只接受 `workflow_dispatch`**，不接受 `pull_request`；
   - 仓库保持公开时，明确确认 fork PR 无法触发该 runner；
   - runner 上不存放长期凭证（推流码从环境注入）。

## Consequences

- 若采纳 C：需要用户提供一台常开机器（OS、是否可装 Minecraft 客户端、上行带宽）。
- 若采纳 B：需要一次仓库设置变更（注册 runner、限制触发），属于需要显式授权的操作。
- 无论哪种，L3 的剩余验证（Minecraft 真实画面、无人值守崩溃重启）都能在同一套 CLI 上完成，不需要改代码。

## Validation

| 载体 | 验收 |
|---|---|
| 托管 runner | 已通过：测试图案 60.27s（#48746316409）、桌面捕获 60.0s / 30.13fps（#48749522082） |
| self-hosted runner | 需验证：6 小时以上连续运行、fork PR 无法触发、日志与 artifact 正常 |
| 自有机器 | 需验证：Minecraft 窗口捕获、72h 连续运行、崩溃自动恢复（supervisor）、音频（如需） |

## Unresolved

1. 三个平台的支持已确认（代码与单测覆盖三平台音频路径）；剩余是每个平台各自的实机验证。
2. 游戏声音需求已确认，相关实现已完成（见运行手册第 11 节）。
3. 若选 self-hosted：是否授权修改仓库 runner 设置，并接受"仅 workflow_dispatch"这一前置限制？
