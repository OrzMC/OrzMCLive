# Streaming（P1 直播链路验证）

状态：L2 已实现（本地探测与离线测试）；不推公网。  
关联：[ADR-0005](../docs/decisions/0005-streaming-health-and-acceptance.md)、[P1 验证计划](../docs/architecture/p1-streaming-validation.md)

本目录只包含**只读**的健康探测工具，用于证明「OBS 说在推流」与「链路真的健康」可以区分。它不采集、不转码、不推流。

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
