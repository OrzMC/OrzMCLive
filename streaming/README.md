# Streaming（P1 直播链路验证）

状态：L2 已实现（本地探测与离线测试）；不推公网。  
关联：[ADR-0005](../docs/decisions/0005-streaming-health-and-acceptance.md)、[P1 验证计划](../docs/architecture/p1-streaming-validation.md)

本目录只包含**只读**的健康探测工具，用于证明「OBS 说在推流」与「链路真的健康」可以区分。它不采集、不转码、不推流。

## 0. 部署方须知（BYO 凭证）

本项目**不提供公共 OAuth 应用**，也不托管他人的令牌。每个部署方自行创建 Google Cloud 项目、
授权自己的频道，配额各自独立。完整步骤见
[BYO OAuth 配置指南](../docs/operations/byo-oauth-setup.md)（约 10–15 分钟，自用无需审核）。

只推固定推流码的话不需要 OAuth，设置 `BROADCAST_INGEST_URL` 即可。

## 1. 范围

- **做**：通过 obs-websocket 5.x 读取 `GetVersion` / `GetStats` / `GetStreamStatus`，归一化成按层组织的 JSONL 采样，并给出 `ok` / `not-streaming` / `degraded` 判定。
- **不做**：推流、调用平台 API（Bilibili/YouTube）、修改 OBS 配置、录制、任何写操作。
- 真实平台推流属于 L3，需要单独授权与测试账号；本目录的 CI 只跑离线单元与协议测试。

## 2. 运行前置（本地）

1. OBS Studio 31+，安装并启用 **obs-websocket 5.x**。
2. WebSocket 服务器只监听 `127.0.0.1`，不要开启公网访问。
3. 设置 WebSocket 密码，并通过环境变量注入（不要写进任何文件）：

```bash
export OBS_WEBSOCKET_URL="ws://127.0.0.1:4455"      # 默认值即此
export OBS_WEBSOCKET_PASSWORD="<本机临时密码>"
```

4. 要求 Node.js 22+（用到内置 `WebSocket` 与 `node:test`），本项目**零第三方依赖**。

## 3. 用法

```bash
cd streaming/probe

# 单次采样，打印一行 JSONL
node src/cli.js once

# 每 5 秒采样一次，同时写入文件
node src/cli.js watch --interval 5 --out samples.jsonl

# 帮助
node src/cli.js --help
```

退出码：`0` 健康，`2` 检测到问题（`not-streaming`/`degraded`），`3` 连接或认证失败。便于脚本与 CI 判断。

## 4. 采样格式（JSONL，一行一个采样点）

```json
{
  "at": "2026-12-08T00:00:00.000Z",
  "process": {
    "obsVersion": "31.0.0",
    "obsWebSocketVersion": "5.5.2",
    "rpcVersion": 1,
    "platform": "windows"
  },
  "encoding": {
    "activeFps": 29.97,
    "averageFrameRenderTimeMs": 12.5,
    "renderSkippedFrames": 1,
    "renderTotalFrames": 3000,
    "outputSkippedFrames": 2,
    "outputTotalFrames": 3000,
    "cpuUsage": 42.5,
    "memoryUsageMb": 900,
    "availableDiskMb": 50000
  },
  "transport": {
    "outputActive": true,
    "outputReconnecting": false,
    "outputDurationMs": 60000,
    "outputBytes": 5000000,
    "outputTimecode": "00:01:00.000"
  },
  "verdict": { "status": "ok", "reasons": [] }
}
```

`transport` 只代表 **本地推流连接**。`outputActive=true` 不等于观众端正常，平台层与观众层证据（L3/L4）必须另外采集。

## 5. 判定规则与默认阈值

| 原因 | 触发条件 | 默认阈值 |
|---|---|---|
| `not-streaming` | `transport.outputActive=false` | — |
| `reconnecting` | `transport.outputReconnecting=true` | — |
| `bytes-stalled` | 输出激活，但相邻两次采样 `outputBytes` 不增长 | 2 次采样 |
| `low-fps` | 输出激活且 `activeFps` 低于阈值 | 25 |
| `render-lag` | `averageFrameRenderTimeMs` 高于阈值 | 33 ms |
| `frame-drops` | 相邻采样 `outputSkippedFrames` 增量占比超阈值 | 1% |
| `cpu-high` | `cpuUsage` 高于阈值 | 90% |
| `disk-low` | `availableDiskMb` 低于阈值 | 2048 MB |

阈值集中在 `src/collect.js` 的 `DEFAULT_THRESHOLDS`，测试覆盖每个分支。

## 6. L2 本地验证步骤（手工，不推公网）

1. 启动 OBS，**不开启推流**，运行 `node src/cli.js once` → 期望 `verdict.status=not-streaming`、退出码 2。这证明探测能识别「没在推」，而不是把空状态当健康。
2. 用 ffmpeg 在回环地址起一个 RTMP 接收端（不出公网），把 OBS 推流目标设为 `rtmp://127.0.0.1:1935/live` 并开始推流：

   ```bash
   ffmpeg -listen 1 -i rtmp://127.0.0.1:1935/live/probe -f null -
   ```

3. 运行 `node src/cli.js watch --interval 2 --out samples.jsonl` → 期望出现 `verdict.status=ok`，且 `transport.outputBytes` 递增；这与步骤 1 的对照即「假在推不会被误判为健康」的证据。
4. 停掉 ffmpeg（模拟链路中断）→ 期望出现 `reconnecting` 或 `bytes-stalled`。
5. 关闭 OBS → 期望退出码 3（连接失败），而不是静默成功。

步骤 2–4 需要本机安装 ffmpeg 与 OBS，因此不在 CI 中执行；CI 只覆盖协议与判定逻辑（见 §7）。

## 7. 测试

```bash
cd streaming/probe
node --test
```

- `test/obs-auth.test.js`：obs-websocket 认证公式与敏感性。
- `test/collect.test.js`：归一化与全部判定分支（含阈值覆盖）。
- `test/probe.integration.test.js`：对抗一个最小 obs-websocket 5.x mock 服务端（`testing/mock-obs-server.js`，仅测试用），覆盖 Hello→Identify→Identified、只读请求、错误密码、缺少密码、请求失败不挂起。

CI：[`.github/workflows/streaming-probe.yml`](../.github/workflows/streaming-probe.yml)，离线运行，不需要 OBS、不需要凭证。

## 8. 安全与凭证

- 不读取、不存储推流密钥；只使用 obs-websocket 的本地密码。
- 密码只经 `OBS_WEBSOCKET_PASSWORD` 环境变量传入，不写入仓库、日志、截图或 artifact。
- 采样文件不含路径、用户名等个人信息。
- 探测是只读的：代码中不存在推流、录制、修改设置或平台 API 调用。

## 9. 技术选择

仓库 `backend/` 尚未确定技术栈且无实现代码。探测工具选择 **Node.js + 零第三方依赖**：

- Node 22+ 内置 `WebSocket` 客户端与 `node:test`，无需安装依赖即可在本地与 CI 运行；
- 便于对手写最小 mock 服务端做协议级测试，避免为了测试引入 WebSocket 库；
- 与将来的技术栈解耦：探测工具只消费 obs-websocket 的 JSON 协议，可随时替换实现。

## 10. 本地回环实验台（`streaming/lab`）

用于在没有 OBS、也不接触真实平台的前提下，端到端验证探测 CLI 的行为。它用
`probe/testing/mock-obs-server.js` 模拟 obs-websocket 5.x，支持按调用序号返回不同状态。

```bash
cd streaming
node --test lab
```

覆盖的场景（CLI 端到端用 `once`，多采样判定用进程内 `connect` + `evaluate`，两者都走真实协议）：

| 场景 | 期望 |
|---|---|
| 输出未激活 | `verdict.status=not-streaming`，退出码 2 |
| 输出激活且字节增长 | `ok`，退出码 0 |
| 输出激活但字节停滞 | 第二个采样点 `degraded` + `bytes-stalled`（证明「假在推」可被识别） |
| OBS 不可达 | 退出码 3，stderr 明确 |
| 非法参数 | 退出码 1 |

这组用例是 L3 的前置：先证明判定逻辑可靠，再接入真实 OBS/平台。

## 11. 观众端探针骨架（`streaming/viewer`）

L3/L4 需要在**独立网络位置**确认观众端真的能读帧（ADR-0005 D3/D4）。本骨架只接受命令行传入的 URL，不内置任何平台地址。

```bash
cd streaming/viewer

# 需要本机安装 ffmpeg/ffprobe
node src/cli.js --url "rtmp://<host>/<app>/<stream>" --window 5
node src/cli.js --url "file:///tmp/clip.mp4" --window 1 --out viewer.jsonl
```

判定：`unreachable`（无法打开）、`no-video`（没有视频流）、`stalled`（窗口内解码帧数不足）、`ok`。
退出码：`0` 正常推进，`2` 不可达或停滞，`3` 工具缺失（ffprobe/ffmpeg 未安装）。

输出字段：`at`、`target`（**已脱敏**，只保留 scheme+host）、`layer=viewer`、`reachable`、`codec`、`width`、`height`、`fps`、`videoStreams`、`framesRead`、`windowSeconds`、`verdict`。

安全约定：

- 原始 URL 绝不出现在日志、JSONL 或 artifact 中；`redactUrl` 会去掉 path 与 query（推流密钥常在 path 里）。
- 只读：不做推流、不做平台 API 调用、不写远端。
- 命令通过 `execFile` 参数数组传递，不经过 shell，避免注入。

测试：`streaming/viewer/test`（脱敏、进度解析、判定分支、工具缺失、本地片段端到端）。CI 中若 runner 没有 ffmpeg，集成用例会自动 `skip` 并在日志中说明。

## 12. 推流监督器（`streaming/broadcast`，YouTube 单平台）

回答“能否不依赖 OBS”：**可以**。Java 版 Minecraft 没有内置推流，所以下界是
`Minecraft 客户端 + 一个编码进程`。本目录用 **ffmpeg 直采直推**代替 OBS（ADR-0006）。

```bash
cd streaming/broadcast

# 1) 只打印将要执行的 ffmpeg argv（stream key 已脱敏），不推流、不需要 key
node src/cli.js --dry-run --capture lavfi --audio lavfi

# 2) 真实推流（需要 key，只能经环境变量注入）
export BROADCAST_INGEST_URL="rtmps://a.rtmps.youtube.com/live2/<stream key>"
node src/cli.js --execute --capture window --title "Minecraft*" --fps 30 --bitrate 6000k --out broadcast.jsonl
```

采集方式：

| `--capture` | 说明 | 平台 |
|---|---|---|
| `window --title "Minecraft*"` | 抓取游戏窗口（`gdigrab`） | Windows |
| `desktop` | 抓取整个屏幕（`gdigrab` / `x11grab`） | Windows / Linux |
| `lavfi` | 测试图案（默认，用于 dry-run 与本地验证） | 任意 |
| `file --path <file>` | 循环回放本地文件（用于链路演练） | 任意 |

编码参数：H.264（`libx264`、`veryfast`、`zerolatency`、`yuv420p`）、关键帧间隔 2 秒（`-g 2×fps`）、
`-maxrate`/`-bufsize` 与 `-b:v` 配套；音频可选 AAC 48 kHz 立体声或 `-an`。输出 `-f flv` 到 RTMPS。

安全约定：

- stream key **只经 `BROADCAST_INGEST_URL` 环境变量**注入，从不放在命令行参数里（避免出现在进程列表与日志）。
- `--dry-run` 的输出与所有 JSONL 字段使用 `redactUrl()` 脱敏；测试会断言 key 不出现在 stdout。
- `--execute` 前会校验环境变量存在；CI 从不执行 `--execute`。

本地验证（不推公网，用 ffmpeg 起回环接收端）：

```bash
# 终端 A：本机接收端
ffmpeg -listen 1 -i rtmp://127.0.0.1:1935/live/probe -f null -

# 终端 B：推流到回环（把 BROADCAST_INGEST_URL 指向 127.0.0.1）
export BROADCAST_INGEST_URL="rtmp://127.0.0.1:1935/live/probe"
node src/cli.js --execute --capture lavfi --audio lavfi --out samples.jsonl
# 期望：samples.jsonl 中出现 verdict.status=ok，outTime 递增；停止接收端后 ffmpeg 退出，CLI 返回 3
```

判定：`ok` / `not-pushing`（输出时钟缺失）/ `degraded`（`output-clock-stalled`、`slow-output-clock`、
`no-frames-captured`、`dropping-frames`、`low-fps`、`low-bitrate`）。

Live API 模式在推流期间按 `--health-interval`（默认 60s，0 关闭）轮询平台 `healthStatus`，
输出 `type=live-event, event=health, phase=during`；停止后再读一次 `phase=final`。
报告优先采用推流中的健康证据（`healthStates` 展示各状态计数），避免停止后的短暂 `noData` 误判。
与 OBS 时期一致：**ffmpeg 在运行不等于健康**，平台层与观众层仍需另外采集（`streaming/viewer` + YouTube 侧）。

## 13. 无人值守自动开播（`--supervise`）

服务器无人值守场景下，单次 `--execute` 不够：推流会因网络、平台限流、窗口丢失而中断。
`streaming/broadcast` 因此提供监督器（supervisor），把「跑一次 ffmpeg」变成可自愈的会话循环。

```bash
export BROADCAST_INGEST_URL="rtmps://a.rtmps.youtube.com/live2/<stream key>"
node src/cli.js --supervise \
  --capture window --title "Minecraft*" \
  --fps 30 --bitrate 6000k \
  --out /var/log/orzmc/broadcast.jsonl
```

行为：

| 情况 | 结果 |
|---|---|
| ffmpeg 退出码非 0（断流/崩溃） | 指数退避 + 抖动后重启（1s→2s→4s…，上限 30s） |
| 连续 `--degraded-restart`（默认 3）个 `degraded` 采样 | 主动结束当前会话并重启 |
| `--max-runtime` 到期 | `completed`，退出码 0，不重启 |
| 重启预算耗尽（`--max-restarts`，默认 5 次 / 5 分钟） | `given-up`，退出码 2 |
| SIGINT / SIGTERM | 停止当前会话，不再重启，退出码 0 |

JSONL 同时记录两类行：`type=sample`（分层采样 + verdict）与 `type=supervisor-event`
（`session-start`/`session-exit`/`restart-scheduled`/`given-up`/`completed`/`stopped`）。

判定阈值（`src/progress.js`）中 `slow-output-clock` 的语义是**输出时钟相对墙钟的推进比例**，
不是固定毫秒数：只有相邻采样间隔 ≥1 秒时才比较，避免把正常的 0.5 秒采样间隔误判为劣化。

本地可复现验证（不含密钥、不出公网）：

```bash
cd streaming/lab && ./local-recovery.sh
```

它会切断并恢复回环接收端，断言「退避重启 → 恢复推流 → 干净结束」。

完整的上线步骤、systemd/NSSM 托管示例、故障处理表见
[无人值守直播运行手册](../docs/operations/unattended-broadcast-runbook.md)。
