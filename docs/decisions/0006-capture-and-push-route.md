# ADR-0006：直播采集与推流实现路线（是否保留 OBS）

- Status: ACCEPTED（用户确认：服务器无人值守自动开播 → 采用 ffmpeg 直采直推 + YouTube 单平台）
- Date: 2026-12-08
- Owners: OrzMC

## Context

用户提出两个约束与一个问题：

1. 前期**只用 YouTube** 作为测试平台（Bilibili 暂不纳入 P1）。
2. 用户可以提供**推流码**（stream key）用于测试。
3. 希望**尽可能减少依赖**，并询问：**是否可以不依赖 OBS 完成直播？**

当前 [ADR-0005](0005-streaming-health-and-acceptance.md) 假设媒体路径为
`Minecraft Camera Client → OBS Studio → 平台`，健康监控依赖 obs-websocket 的 `GetStats` / `GetStreamStatus`。

Java 版 Minecraft **没有内置推流能力**（Bedrock 有平台串流，Java 没有）。因此“零依赖”的下界是：
**Minecraft 客户端（渲染画面）+ 一个编码/推流进程 + 网络**。问题只剩“编码/推流进程”用谁。

## Options

### A. 保留 OBS（现状）

- 优点：游戏捕获（GPU 层）稳定；多源合成、叠加、音频混音、录制成熟；obs-websocket 提供丰富健康指标。
- 代价：需要安装与版本管理、GUI 配置漂移、obs-websocket 认证、自动化和 CI 复杂、桌面环境依赖。

### B. ffmpeg 直采直推（推荐）

用 ffmpeg 抓取游戏窗口/桌面并直接编码推 RTMPS 到 YouTube，去掉 OBS。

- 输入（按直播机 OS 选择）：
  - Windows：`gdigrab`（`-f gdigrab -i title="Minecraft*"` 或 `-i desktop`）
  - Linux：`x11grab`（配 Xvfb 或真实 X）
  - 也可接受 `lavfi`（测试用）或文件（回放测试用）
- 输出：`-c:v libx264 -tune zerolatency -g <2×fps> -b:v <码率> -maxrate -bufsize` + `-c:a aac`，`-f flv rtmps://a.rtmps.youtube.com/live2/<stream key>`
- 健康数据源（替代 obs-websocket）：
  - 编码/传输层：ffmpeg `-progress pipe:1`（frame、fps、bitrate、total_size、out_time_us、drop_frames、speed）
  - 平台层：YouTube Live API `liveStreams.healthStatus`（可选，需 OAuth）或观众端探测
  - 观众层：已有 `streaming/viewer`（ffprobe/ffmpeg 拉流窗口帧数）
- 优点：单一二进制依赖、命令行可版本化、无 GUI 状态、CI 可 dry-run、证据为纯文本 JSONL。
- 代价/风险：
  - `gdigrab` 依赖窗口在前台且未被遮挡（全屏抓取可用 `-i desktop`）；窗口标题匹配可能因启动器/全屏切换失效。
  - 无多源合成/叠加/转场；无 OBS 的“场景”概念。
  - 音频采集要单独指定设备（`-f dshow -i audio=...` / `-f alsa` / `pulse`），设备名易变。
  - 编码参数与平台要求需自行匹配（关键帧间隔、码率、分辨率、帧率）。
  - 无 OBS 自带的重连策略，需要在监督进程里实现退避重连。

### C. Minecraft 客户端内嵌推流（自研 mod）

- 优点：进程最少、无外部捕获、可精确控制帧。
- 代价：需要在客户端内绑定编码器（x264/平台 SDK），开发与跨平台成本极高，属客户端 mod 范围，需要单独授权与长期维护。
- 结论：P1 不做，保留为远期选项（若 B 的捕获可靠性不达标且长期需要）。
- 现成方案调研见 [ADR-0007](0007-client-side-streaming-mod-survey.md)：Modrinth/GitHub 上没有把
  "Java 客户端画面编码并推到 RTMP/YouTube"作为功能的成熟免费 mod，因此该选项当前不可直接采用。

## Decision

用户于 2026-12-08 确认“服务器无人值守自动开播”，据此采纳 **B**：

- P1 主线改为 **ffmpeg 直采直推 + YouTube 单平台**（D7 从“先 C 后 A”改为“YouTube-only + ffmpeg”）。
- **保留 OBS 路径作为可选备份**：`streaming/probe` 的 obs-websocket 探测不删除，若 gdigrab/x11grab 捕获不可靠，可切回 A 而不重写监控（两条路径都产出同样的分层 JSONL 契约）。
- 平台层健康优先使用 **YouTube Live API `healthStatus`**；若 OAuth 成本高，先以**观众端探测 + 人工核对**替代，并在证据里注明数据源。
- Bilibili 相关项（D3）暂时冻结，不纳入 P1。

## Consequences

### 无人值守带来的追加要求（已实现或已记录）

| 要求 | 落地 |
|---|---|
| 推流进程崩溃/断流自动恢复 | `streaming/broadcast` 的 supervisor：指数退避 + jitter、重启预算、放弃并返回码 2 |
| 连续劣化自动重启 | 连续 N 个 `degraded` 采样后主动重启（`--degraded-restart`，默认 3） |
| 干净结束不误重启 | `--max-runtime` 到期 → `completed`，退出码 0 |
| 操作员停止 | SIGINT/SIGTERM → 停止当前会话且不再重启 |
| 可审计 | 采样与 supervisor 事件写入同一 JSONL（`type=sample|supervisor-event`） |
| 密钥不落盘 | 仅 `BROADCAST_INGEST_URL` 环境变量；日志/JSONL 脱敏 |
| 本地可复现验证 | `streaming/lab/local-recovery.sh`：切断接收端 → 观察退避重启 → 恢复推流 |
| 真实平台冒烟（测试图案） | 已通过：GitHub Actions runner→YouTube RTMPS 推流 60.27s、118 个 ok 采样、6.2 MB、0 丢帧、退出码 0（Run #48746316409） |
| 真实平台冒烟（屏幕捕获） | 已通过：Linux x11grab on Xvfb → YouTube RTMPS，60.0s、112 个 ok 采样、30.13fps、5.1 MB、退出码 0（Run #48749522082） |
| Live API 全链路 | 已通过：建流→绑定→自动开播→推流 30s→结束→`health=good`（`configurationIssues=[]`）→清理（Run #48772246518） |
| 密钥不泄漏 | 冒烟日志与 artifact 中 key 出现次数为 0；`redactSecrets` 覆盖 ffmpeg stderr |

仍待输入/未实现：客户端自动登录启动、告警通道（webhook/邮件）、YouTube Live API 自动建流。

- 依赖清单从 `Minecraft + OBS + obs-websocket + ffmpeg(可选)` 降为 `Minecraft + ffmpeg`。
- 需要新增“推流监督器”：构建 ffmpeg 命令、解析进度、判定、断流重连、脱敏日志。
- 故障注入矩阵变化：不再有“OBS 崩溃”，改为“ffmpeg 进程退出 / 窗口捕获失败 / 窗口被遮挡 / 音频设备消失 / 网络中断”。
- 证据契约需统一：`streaming/broadcast` 输出与 `streaming/probe` 相同的分层字段（process / encoding / transport + verdict），便于平台层合表。
- 观众端探测（`streaming/viewer`）成为观众层证据的**必需**来源，因为本地 ffmpeg 自报“在推”同样不等于平台正常。

## Validation

1. `--dry-run` 生成的命令不包含明文 stream key（日志与 artifact 只出现脱敏 URL）。
2. 本地回环推流（推 `rtmp://127.0.0.1` 的接收端）能产出 `ok` 采样，断流后判定为 `stalled`/`not-pushing`。
3. 真实 YouTube 推流（用户提供 stream key，经环境变量注入）能读到 `liveStreams.healthStatus=good|ok` 或观众端可播放。
4. 窗口捕获失败（关闭客户端 / 遮挡 / 标题不匹配）能被检测为 `capture-failed`，而不是静默空流。
5. 全流程无明文密钥进入仓库、日志、截图或 artifact。

## Unresolved

1. 直播机操作系统（决定 `gdigrab` 还是 `x11grab`，以及音频设备参数）。
2. 目标分辨率 / 帧率 / 码率（YouTube 创建直播流时也会设定，需一致）。
3. YouTube Live API 是否启用（决定平台层是 API 还是观众端探测）。
4. 是否接受“单画面、无叠加”，以换取去掉 OBS。
5. 是否允许在直播机上长期运行 ffmpeg 监督进程（与 L4 载体相关）。

---

## 附录 A：凭据与触发方式（安全约束）

真实推流会消耗真实带宽并向真实平台发送内容，因此：

| 约束 | 要求 |
|---|---|
| 触发方式 | 真实推流**只允许** `workflow_dispatch` 手动触发；**禁止**绑定 `pull_request`（fork PR 不可访问 secret，且 PR 触发等于把密钥路径暴露给任意 PR） |
| 密钥存放 | 仓库或 Environment secret，名称建议 `BROADCAST_INGEST_URL`；GitHub Environment（例如 `youtube-test`）建议开启 required reviewers |
| 密钥传递 | 只经环境变量注入进程；**不放在 argv**、不写入文件、不写入日志/JSONL/artifact |
| 日志校验 | `--dry-run` 输出与 JSONL 全部使用 `redactUrl()`；测试断言 key 不出现在 stdout |
| 本地验证 | `BROADCAST_INGEST_URL` 由本机环境变量提供；回环验证用 `rtmp://127.0.0.1:1935/...`，不涉及任何真实密钥 |
| 停止条件 | 任何未脱敏的 URL 出现在输出中 → 立即中止（CLI 已内置该检查） |

设置方式（由 Owner 在有密钥的机器上执行，不要把密钥贴进聊天/issue）：

```bash
gh secret set BROADCAST_INGEST_URL --repo OrzMC/OrzMCLive
# 或使用 Environment：
gh secret set BROADCAST_INGEST_URL --repo OrzMC/OrzMCLive --env youtube-test
```

CI 中真实推流的 job 形态（尚未启用，等待 L3 输入）：

```yaml
on:
  workflow_dispatch:        # 只有手动触发
jobs:
  push-smoke:
    environment: youtube-test   # 可配置 required reviewers
    steps:
      - run: node streaming/broadcast/src/cli.js --execute --capture lavfi --audio none --out samples.jsonl
        env:
          BROADCAST_INGEST_URL: ${{ secrets.BROADCAST_INGEST_URL }}
      - uses: actions/upload-artifact@v4
        with:
          name: broadcast-samples
          path: samples.jsonl
```

---

## 附录 B：改用 OBS 到底"省掉了什么"（常见误解）

结论先说：**OBS 一站式解决的是"采集 / 编码 / 推流 / 录制 / 多源合成"，不是整个直播系统。**
换成 OBS 之后，下列组件依然必须存在：

| 组件 | 作用 | OBS 是否覆盖 |
|---|---|---|
| Minecraft 客户端 | 渲染画面（没有画面就无从采集） | ❌ 必须 |
| CameraOperator + 恢复适配层 | 机位/滑轨/玩家 POV、断线恢复、隐私排除 | ❌ 必须 |
| 平台侧健康 | 观众端是否真的能看（OBS 的"在推"不等于平台正常） | ❌ 必须（`liveStreams.healthStatus` 或观众端探测） |
| 观众端探测 | 独立网络位置拉流验证 | ❌ 必须（`streaming/viewer`） |
| 进程监督与重启 | OBS 崩溃后自动恢复 | ❌ 必须自己写 |
| 密钥管理 | 推流码注入与不落盘 | ⚠️ 反而是 OBS 的弱项（见下） |
| CI / 回归验证 | 无人值守跑通链路 | ⚠️ OBS 需要桌面会话，成本显著更高 |

### 依赖清单对比

| 能力 | ffmpeg 路线 | OBS 路线 |
|---|---|---|
| 画面采集 | `gdigrab` / `x11grab`（窗口遮挡敏感） | 游戏捕获（GPU 层，更稳） |
| 编码 | `libx264`/`nvenc` | 内置（同等能力） |
| 推流 + 重连 | 需自己实现重连 | 内置重连 |
| 录制 | `-f mp4` | 内置 |
| 多源合成 / 叠加 / 转场 | 不支持 | 支持 |
| 无人值守启动 | CLI + 环境变量 | 命令行启动 + 仍需桌面会话；obs-websocket 才能动态改设置 |
| CI 中可验证 | 已实现（离线 + 本地 ffmpeg 编码） | 需 Xvfb + 桌面 + 预置 profile，脆弱且重 |
| 依赖体积 | 单二进制（数十 MB） | 应用 + 插件 + 配置目录 |
| 推流码存放 | 只经环境变量，进程内存 | **默认明文写在 profile JSON 里** |

### 两个必须知道的陷阱

1. **推流码落盘**：OBS 把 stream key 明文保存在 `profiles/<name>/basic.ini` 附近的服务设置里。
   无人值守方案若把 key 写进 profile，就违反"凭证不入库、不落盘到仓库/artifact"的约束。
   可行替代是运行时通过 obs-websocket `SetStreamServiceSettings` 注入（仅内存），但那又回到
   "需要 obs-websocket + 额外代码"。
2. **GUI 依赖**：OBS 是桌面应用。Windows 需要交互式桌面会话；Linux 需要 X/Wayland。
   CI 里跑要 Xvfb + 桌面环境 + 预置配置，这与"依赖尽可能少"相反。

### 因此

- 若直播是**有人值守、需要叠加/场景**：OBS 是正确选择，我们保留 `streaming/probe`（obs-websocket 只读探测）即可复用。
- 若直播要**无人值守、可回归、依赖少**：ffmpeg 路线更合适，且基础代码已就绪。
- 两条路线共享同一份分层 JSONL 契约，切换不需要重写监控与判定。
