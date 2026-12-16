# 直播机验收清单（任何平台 / 任何部署方）

更新日期：2026-12-15  
适用：Windows / Linux / macOS 的受控机器。每个步骤都给出**命令、期望输出、失败判据、要保存的证据**。  
关联：[BYO OAuth 配置](byo-oauth-setup.md)、[无人值守运行手册](unattended-broadcast-runbook.md)

---

## 0. 环境自检（必须先通过）

> Windows 注意：必须在**已登录的桌面会话**里运行。Session 0（服务/远程）中进程能启动但
> 抓不到窗口，`check-host` 会报 `interactive-session` FAIL。
>
> 自动进服：`orzmc client -s <server>[:port]`（orzmc ≥ 2.19.0）。若服务器要求 `/login`，
> 仍需人工登录一次或服务器侧免登录。

```bash
cd streaming/broadcast
node scripts/check-host.mjs
```

Windows 一键：双击 `streaming/host/scripts/run-local.cmd`（含环境检查与客户端/推流编排）。

期望：`ready: yes`，且 `[ok]` 覆盖 `node / ffmpeg / libx264 / capture-device`。

| 失败项 | 处理 |
|---|---|
| `node` FAIL | 安装 Node 22+ |
| `ffmpeg` / `libx264` FAIL | 安装带 libx264 的 ffmpeg |
| `capture-device` FAIL | Windows 需 `gdigrab`、Linux 需 `x11grab`、macOS 需 `avfoundation` |
| `display` FAIL（Linux） | 进入桌面会话，或 `Xvfb :99 & export DISPLAY=:99` |
| `audio-device` warn | 按 §2 配置游戏声音（不阻塞画面验证） |

**证据**：保存 `check-host.mjs --json` 的输出。

---

## 1. 画面捕获

### 1A. Windows（抓 Minecraft 窗口）

```powershell
$env:BROADCAST_INGEST_URL="rtmps://a.rtmps.youtube.com/live2/<固定推流码>"
node src/cli.js --execute --capture window --title "Minecraft*" --fps 30 --bitrate 6000k `
  --max-runtime 30 --out /tmp/picture.jsonl
```

- 期望：`verdict.status=ok` 持续出现，`encoding.fps≈30`，`transport.outTimeMs` 递增
- 失败判据：`no-frames-captured`（窗口标题不对/被遮挡）、`low-fps`（CPU 不足）
- 备选：`--capture desktop`（全屏抓取，避免窗口遮挡问题）

### 1B. Linux（整屏）

```bash
export BROADCAST_INGEST_URL="rtmps://a.rtmps.youtube.com/live2/<固定推流码>"
node src/cli.js --execute --capture desktop --fps 30 --bitrate 6000k --max-runtime 30 --out /tmp/picture.jsonl
```

### 1C. macOS（整屏）

```bash
ffmpeg -f avfoundation -list_devices true -i ""    # 确认屏幕索引（通常 1）
node src/cli.js --execute --capture desktop --fps 30 --bitrate 6000k --max-runtime 30 --out /tmp/picture.jsonl
```

**证据**：`/tmp/picture.jsonl`；YouTube Studio 中确认有画面（若用固定码）。

---

## 2. 游戏声音

先列出设备：`node src/cli.js --list-audio`

| 平台 | 命令片段 | 说明 |
|---|---|---|
| Windows | `--audio device --audio-device "CABLE Output (VB-Audio Virtual Cable)"` | 需启用立体声混音或装 VB-Cable |
| Linux | `--audio desktop --audio-sink <sink>` | 或 `--audio device --audio-device <monitor 源>` |
| macOS | `--audio avfoundation --audio-device <音频索引>` | 系统声音需 BlackHole |

期望：采样中 `ok` 持续；推流结束后在 YouTube 侧回放能听到游戏声音。

失败判据：

- 有声无画 / 有画无声 → 检查 `-map` 是否生效（日志里 `audio.kind` 是否为 device/desktop）
- 杂音/回声 → 关闭"音频增强"，不要同时外放并用麦克风采集
- 音画不同步 → 统一 48 kHz；检查 CPU（`low-fps` / `drop_frames`）

**证据**：`/tmp/audio.jsonl`；一段 30 秒的回放链接（unlisted 即可）。

---

## 2.5 编码规格（首版 1080p30，按 YouTube 官方要求）

首版直播机规格：**1920x1080 @ 30 fps / 6000 kbps**（YouTube 官方 1080p30 视频码率范围 3000–6000 kbps，
取上限），关键帧 2 秒，H.264 High@4.1，CBR（bufsize 2x），音频 AAC 192 kbps / 48 kHz 立体声。
CLI 会在 Live API 模式下校验码率是否落在官方区间，越界时输出 `settings-warning` 事件。

开播前必须先完成服务器登录：宿主会在启动推流前读取客户端日志并等待登录成功（见
[宿主编排 §8](../../streaming/host/README.md)）；不要在直播画面里输入密码。

## 3. Live API 开播（推荐方式）

前置：按 [BYO 配置](byo-oauth-setup.md) 设置 `YOUTUBE_CLIENT_ID/SECRET/REFRESH_TOKEN`。

```bash
node src/cli.js --live-api --supervise \
  --capture window --title "Minecraft*" \
  --audio device --audio-device "<设备名>" \
  --fps 30 --bitrate 6000k \
  --privacy unlisted --live-resolution 1080p --live-frame-rate 30fps \
  --max-runtime 30 --delete-after --out /tmp/live.jsonl
```

期望的 `type=live-event` 序列：

```
stream-created → broadcast-created → bound → push-finished → broadcast-completed → health=good → broadcast-deleted → stream-deleted
```

失败判据：

| 事件 | 含义 |
|---|---|
| `failed` + `invalid_grant` | token 过期（Testing 7 天）→ 重新授权 |
| `failed` + `quotaExceeded` | 当日配额用尽 |
| `health` = `bad` / 有 `configurationIssues` | 编码参数与 broadcast 设置不一致（分辨率/帧率） |
| 只有 `stream-created` 后停止 | 检查网络/代理 |

**证据**：`/tmp/live.jsonl` + 报告：

```bash
node scripts/summarize-jsonl.mjs /tmp/live.jsonl
```

---

## 4. 无人值守重启（supervisor）

```bash
node src/cli.js --live-api --supervise --capture window --title "Minecraft*" \
  --fps 30 --bitrate 6000k --max-runtime 120 --out /tmp/recovery.jsonl &
SUP=$!
sleep 20
# 注入故障：杀掉 ffmpeg（模拟崩溃）
pkill -f "ffmpeg .*rtmp" || true
wait $SUP
```

期望 JSONL：

```
session-start → session-exit reason=exit → restart-scheduled delayMs=... → session-start → ok 采样恢复 → completed
```

- 失败判据：`given-up`（重启预算耗尽）、或重启后没有新的 `ok` 采样
- 可选：断开网络 10 秒后恢复，观察同样的退避重连

**证据**：`/tmp/recovery.jsonl` + `summarize-jsonl.mjs` 输出（`restarts` 应 ≥1）。

---

## 4.5 宿主编排（客户端 + 推流）

把客户端也交给编排器，才能真正无人值守：

```bash
export ORZMC_CLIENT_ARGS='client -v 26.3 -u <camera-account>'
node streaming/host/scripts/run.mjs
```

期望 JSONL 事件：`client-started → broadcast-started → (故障) exit-detected → client-restart-scheduled / broadcast-restart-scheduled`。

失败判据：`given-up`（客户端重启预算耗尽）；或客户端重启后没有新的 `broadcast-started`。

三平台托管方式见 [宿主编排说明](../../streaming/host/README.md)。

## 5. 长稳（L4，自定时长）

1. 用 `--supervise` 启动，`--max-runtime` 设为目标时长（或交给 systemd 常驻）
2. 定期采样写入同一个 JSONL
3. 结束后出报告：

```bash
node scripts/summarize-jsonl.mjs /tmp/broadcast.jsonl
```

报告包含：时间范围、ok 占比（可用性）、最长连续劣化、重启次数、平台健康、结论。

通过判据（默认，需部署方确认）：`ok` 占比 ≥ 99%、无 `not-pushing`、无 `given-up`、平台 `health=good`。

---

## 6. 交付物清单（每个部署方留档）

- [ ] `check-host.mjs --json` 输出
- [ ] 画面 JSONL + 结论
- [ ] 音频 JSONL + 回放链接
- [ ] Live API JSONL（含 `health=good`）
- [ ] 重启 JSONL（含 `restart-scheduled` 与恢复后的 `ok`）
- [ ] 长稳报告（如做了 L4）
- [ ] 直播机的 systemd/NSSM 配置（不含凭证）

> 以上所有文件都不应包含 stream key 或 OAuth 凭证；本项目日志已脱敏，仍建议交付前 `grep -i "live2/"` 检查一次。

---

## 附录：实机验证记录（Windows 11 / Minecraft 26.3 / 离线服务器）

2026-12-12 在一台 Windows 11 机器（Session 1 桌面会话）上完成：

| 项目 | 结果 |
|---|---|
| 环境自检 | node/ffmpeg/libx264/`gdigrab` 全通过；`interactive-session` 通过（Session 1） |
| 客户端启动 | `orzmc client -v 26.3 -u <account>`，窗口 `Minecraft 26.3` |
| 窗口捕获 | `--capture window --title "Minecraft 26.3"` 正常抓帧 |
| 主菜单推流 | 30 s → 56 ok / 1 degraded、30.2 fps、3.2 Mbps、11.5 MB、0 丢帧、exit 0 |
| 进服后推流 | 28.9 s → 56 ok（98.25%）、30.15 fps、3.1 Mbps、0 丢帧、exit 0 |
| 平台侧 | 本次用本地回环 RTMP 接收端验证，未涉及 YouTube（无平台健康数据） |

### 实机发现的三个注意点

1. **窗口标题随状态变化**：主菜单为 `Minecraft 26.3`，进服后变为
   `Minecraft 26.3 - Multiplayer (3rd-party Server)`。gdigrab 的 `title=` 是精确匹配，
   无人值守建议用 `--capture desktop`，或按实际标题配置并在进服后重启推流。
2. **离线服务器通常需要 `/login`**：未登录时服务端反复提示，画面可能黑屏/受限。
   无人值守必须解决自动登录（密码只能来自本机环境变量，不能进仓库）。
3. **键盘注入在受限环境可能被拦截**：本次 agent 会话里鼠标注入可用、`SendKeys`/`keybd_event`
   均被忽略（环境有独立的 UI 驱动）。真实桌面会话通常可用，但**必须在直播机上实测**，
   否则自动登录会静默失败。

### 结论

`Minecraft 窗口 → gdigrab → H.264 → RTMP` 在真实客户端上成立（两条路径均 0 丢帧、约 30 fps）。
剩余未验证项：真实 YouTube 平台（需要 `YOUTUBE_*` 凭证）与自动登录在目标机器上的可用性。

---

## 附录 B：2026-12-12 YouTube 真实开播与故障恢复实测

环境：Windows 11（已登录桌面会话）、Minecraft 26.3 + `orzmc 2.19.0`、ffmpeg 8.1.1、
国内网络经 Clash Verge（TUN + mixed-port 7897）。凭证为本机 BYO OAuth（未入库）。

### B1. 平台侧真正开播的两个必要条件

| 条件 | 错误做法 | 正确做法 | 证据 |
|---|---|---|---|
| ingest 协议 | RTMPS 443 | **RTMP 1935** | RTMPS：broadcast 停在 `ready`、`403 Invalid transition`、`health=noData`；RTMP：`live` → `complete ok` → `health=good` |
| 音轨 | `-an` | **静音 AAC 音轨** | 纯视频即使走 RTMP 仍 `noData`；补静音轨后 `good` |

无采集设备的主机现在由 `buildPushCommand` 自动补 `anullsrc`，无需额外参数。

### B2. 两种模式都通过

| 模式 | 命令要点 | 实测 |
|---|---|---|
| Live API | `--live-api --ingest-proto rtmp` | `stream-created → bound → broadcast-completed → health=good`，211 采样 / 210 ok |
| 固定直播码 | `BROADCAST_INGEST_URL=rtmp://a.rtmp.youtube.com/live2/<key>`（不加 `--live-api`） | 44 s、83 采样 / 82 ok、平台侧 `live`、`health=good`、`complete ok` |

### B3. 故障恢复（无人值守的核心）

| 注入 | 结果 |
|---|---|
| 杀掉 ffmpeg | `session-exit(code=4294967295)` → `restart-scheduled(delay≈1s)` → `session-start attempt=2` → 采样继续增长 → `health=good` |
| 杀掉 Minecraft 客户端 | `game-monitor-ended(exited)` → 重启客户端（`spawned client-launcher`）→ 重建 broadcast（`stream-created → bound`）→ `health=good` |
| 到达 `HOST_MAX_RUNTIME_MS` | `stopping(max-runtime)` → `broadcast-stop(exited)` → `broadcast-completed` → `health=good` → 客户端与进程全部退出 |

`summarize-jsonl` 能正确统计：`重启次数 1`、`平台健康 good`、ok 97.65%。

### B4. 仍未验证

| 项 | 状态 | 备注 |
|---|---|---|
| 真实游戏声音 | ✅ 已通过（见 B5） | Stereo Mix 启用后 `mean_volume -19.4 dB` |
| L4 72h 长稳 | ⏳ 待执行 | 需要连续机器与时间窗口；受频道每日直播次数限制，可能需分片 |
| Linux / macOS 真机 | ⏳ 待执行 | 目前只在 CI 与文档层面覆盖，按 §1B/§1C 执行 |
| 播放器侧人眼验收 | ⏳ 待执行 | 需在直播后用播放器手动选 1080p60 确认 |

### B5. 真实游戏声音（Stereo Mix，2026-12-12 实测通过）

本机为 **Windows 10 Home 26H2 (build 26300)**，Realtek 驱动的 Stereo Mix 默认在 DirectShow
层不可见。在「声音控制面板 → 录制 → 显示禁用的设备」中启用后，ffmpeg 立即可见：

```text
"Stereo Mix (Realtek(R) Audio)" (audio)
```

验证：播放 1 kHz 正弦、同时采集 3 秒，`volumedetect` 得到 `mean_volume: -19.4 dB`（静音设备为 -91 dB）。

直播命令：

```bash
node streaming/broadcast/src/cli.js --live-api --supervise --ingest-proto rtmp \
  --capture window --title "Minecraft*" --fps 30 --bitrate 6000k \
  --audio device --audio-device "Stereo Mix (Realtek(R) Audio)"
```

注意：Stereo Mix 捕获的是**全部系统输出**（游戏、音乐、通话提示音都会进直播），
直播机上应避免同时播放无关音频。

### B6. 接真实音频后暴露并修复的三个问题

| 现象 | 根因 | 修复 |
|---|---|---|
| 197 次 `no-frames-captured`、丢 487 帧 | `-progress` 输出节奏与 500ms 采样不同步，同一块被读两次 | 判定去抖：连续两次 frames 不变才计故障（直接调用方保持严格判定） |
| ffmpeg 在 frame 273 处卡死并触发重启 | Windows dshow 音频缓冲默认值使 ffmpeg 阻塞 | gdigrab 加 `-thread_queue_size 1024`，dshow 加 `-audio_buffer_size 50` |
| 启动时 6 次 `Error opening input file title=...` 后 `given-up` | 窗口尚未可抓取，supervisor 把启动等待耗在重启预算上 | `startBroadcast` 改为 async，先用单帧 gdigrab 探测窗口（最多 90s），就绪后再启动 |

修复后同配置：**462 采样 / 461 ok / 1 degraded、丢帧 86、零崩溃重启、`health=ok`**。

### B7. 画质与流畅度：分辨率才是第一位（2026-12-12）

验收时"画面糊"的真正原因不是码率，而是 **Minecraft 记住了 854x480 的小窗口**：
编码器一直在为 480p 分配 6-9 Mbps，平台拿到的仍是 480p。`options.txt` 的
`overrideWidth/Height` 会被客户端在退出时重写，改它无效。

修复：宿主启动推流前用 `HOST_WINDOW_SIZE=1920x1080` 调整**客户区**（自动扣除窗口边框），
日志出现 `window-resize result=client=1920x1080`，随后 `capture-ready ready=true`。

#### YouTube 官方直播编码参考（1080p）

| 项目 | 官方建议 | 本项目默认 |
|---|---|---|
| 分辨率 / 帧率 | 1920x1080 @ 30 或 60 fps | 1920x1080 @ 60 fps |
| 视频码率（1080p30） | 3000–6000 kbps | 6000 kbps |
| 视频码率（1080p60） | 4500–9000 kbps | 9000 kbps |
| 关键帧间隔 | 2 秒（最多 4 秒） | 2 秒（`-g 60 -keyint_min 60 -sc_threshold 0`） |
| 编码器 / profile | H.264 High | `libx264 -profile:v high -level 4.1` |
| 码率控制 | CBR | `-minrate = -maxrate = -b:v`，`nal-hrd=cbr`，`bufsize` 2x |
| 音频 | AAC-LC 48 kHz 立体声，≥128 kbps | AAC 192 kbps |

#### 三组配置实测对比（同一台 i7-9750H）

| 配置 | 分辨率 | 平均码率 | 帧率 | 丢帧 | healthStatus |
|---|---|---|---|---|---|
| 旧：veryfast + zerolatency, 30fps/6000k | 854x480 | 2538 kbps | 30.3 | 86 | `ok` |
| 新：faster + CBR, 30fps/6000k | 854x480 | 6208 kbps | 30.2 | 46 | `good` |
| 新：faster + CBR, 60fps/9000k | 854x480 | 9174 kbps | 60.6 | 89 | `good` |
| 目标：faster + CBR, 60fps/9000k | **1920x1080** | 待复测（API 限流） | — | — | — |

`-tune zerolatency` 会关闭 B 帧和 lookahead，是同码率下画面发糊的主因，已从默认值移除；
`--tune` 仍可显式指定给算力不足的机器。

#### 播放器侧注意

YouTube 直播的清晰度还取决于观众端的「画质」自动选择：直播刚开播的一两分钟内，
转码档位可能还停在较低分辨率，观众需要手动选到 1080p60 才能看到真实画质。
验收时请以 **YouTube Studio 的「流健康状况」= 良好** 加上播放器手动 1080p60 为准。

#### API 配额注意（本次踩坑）

`liveStreams.insert` / `liveBroadcasts.insert` 有按用户的请求速率限制。短时间内反复测试会命中
`403 User requests exceed the rate limit`，此时**建流成功、建 broadcast 失败**，于是产生孤儿
stream（已修复：创建失败即删除）。宿主现在对持续失败的推流做指数退避（5s→…→5min），
避免把限流放大。做多轮验收时应间隔进行，或改用固定直播码模式（不调用 API）。

此外还存在**频道每日直播次数上限**（免费频道一天只能开少量直播）：达到上限后即使配额与速率都
正常，也无法再创建或开始直播，需等待 24 小时。排验收计划时必须把这个限制算进去，
长稳（L4）尤其需要分片或改用固定直播码 + 长时间单次直播。

#### 固定直播码模式的能力边界

固定直播码不调用 API，因此：

- ✅ 不受 API 配额/速率影响，也不消耗建流次数；
- ✅ 少一次网络依赖，推流路径更短；
- ❌ **读不到平台侧 `healthStatus`**，只能靠本地 ffmpeg 指标 + 观众端确认“真的在播”；
- ❌ **不会自动结束直播**：宿主退出后频道仍显示在播，必须在 Studio 手动停止（宿主退出时会打印提醒并写入 `manual-stop-required` 事件）。

### B8. 1080p60 最终配置（NVENC）与四个连带 bug（2026-12-12）

把分辨率修成 1920x1080、帧率提到 60 之后，CPU 编码（x264 faster）在这台 i7-9750H 上撑不住：
32 个 `output-clock-stalled`、110 丢帧。改用 GPU 编码后一次跑通。

最终配置（`host.env.ps1` 的固定直播码模式）：

```powershell
$env:BROADCAST_ARGS = '--supervise --capture window --title "Minecraft*" --fps 60 --bitrate 9000k \
  --encoder nvenc --audio device --audio-device "Stereo Mix (Realtek(R) Audio)"'
```

| 项目 | 值 |
|---|---|
| 采集 | gdigrab 窗口，1920x1080（`HOST_WINDOW_SIZE` 自动调整客户区） |
| 帧率 | 60（`--fps` 同时驱动采集与编码） |
| 编码 | `h264_nvenc`，`-preset p5 -tune hq -rc cbr -bf 3 -spatial-aq 1 -temporal-aq 1 -rc-lookahead 20` |
| profile / level | High / **4.2**（1080p60 的最低等级；4.1 只够 1080p30） |
| 码率 | 9000 kbps CBR，bufsize 18000k，2 秒关键帧（`-g 120`） |
| 音频 | AAC 192 kbps，Stereo Mix 系统声音 |

实测（266 秒）：**514 采样 / 514 ok / 0 degraded**、平均 **9185 kbps**、**62 fps**、292 MB、
丢帧 366（2.3%，主要来自 gdigrab 在 1080p60 的抓取损耗）、单会话无重启。

#### 这一轮修掉的四个真问题

| 现象 | 根因 | 修复 |
|---|---|---|
| `ffmpeg exited with code -22` | `-keyint_min` / `-sc_threshold` 是 x264 专用，h264_nvenc 不认 | NVENC 分支去掉这两个参数（GOP 由 `-g` 决定） |
| `InitializeEncoder failed: Invalid Level` | `-level 4.1` 不支持 1080p60 | 按帧率选等级：>30fps 用 4.2，否则 4.1 |
| 60fps 反而不流畅 | `--fps` 只改了输出，gdigrab 仍按 30fps 抓，编码器重复帧补齐 | `--fps` 同时设置采集帧率（`-framerate 60 -r 60`） |
| 调窗口后 6 次 `Error opening input file` | 改客户区会让客户端重建窗口，resize 前探测的标题失效 | resize 后等 3 秒重新探测标题，再探测可抓取 |

#### 硬件分工建议

- 有独显（NVENC）→ `--encoder nvenc`，CPU 占用接近 0，1080p60 稳定；
- 只有 CPU → `--fps 30 --bitrate 6000k`（x264 faster 在 i7-9750H 上 30fps 无压力）；
- 无采集设备 → 自动补静音音轨（仍需 `--ingest-proto rtmp` 或固定直播码）。

---

### B9. 抓屏帧率上限实测（2026-12-14）：本机规格是 1080p30

24 小时后的复测暴露了一个之前没量化的瓶颈：**gdigrab 抓 1080p 只能到 50 fps 左右**，
推 60 fps 时一半是重复帧，观众端看到的就是「能播但卡」。

实测（Minecraft 聚焦 118 fps，显示器 144 Hz，RTX 2070 Max-Q）：

| 抓屏方式 | 分辨率 | 实际帧率 | speed | 备注 |
|---|---|---|---|---|
| gdigrab 窗口 | 1080p | 51-52 | 0.98x | CPU GDI BitBlt，500 MB/s 拷贝 |
| ddagrab（DXGI，全屏/裁剪） | 1080p | 56 | 0.998x | GPU 路径，但抓的是屏幕 |
| **gdigrab 窗口** | **1080p** | **29-30** | **1.01x** | **选定方案** |
| gdigrab 窗口 | 720p | 57 | 1.00x | 备选 |

关键结论：

1. **编码器不是瓶颈**（合成源 2.64x），瓶颈在抓屏路径。OBS Game Capture 能 1080p60 是因为它
   hook 进游戏进程直接拿 D3D11 共享纹理（零 CPU 拷贝），而 ffmpeg 的 gdigrab 走 GDI 系统内存。
2. **ddagrab 不可用于无人值守**：它抓的是屏幕画面，窗口被遮挡时直播里就是遮挡物；gdigrab 抓的是
   窗口本身，实测用记事本全屏遮挡后仍能正确抓出游戏画面。
3. **失焦会降帧**：Minecraft 窗口失去焦点时自动降到 ~29 fps（实测 118 → 29）。无人值守时不碰电脑
   即可，但调试时终端抢焦点会让画面明显变卡。
4. 因此本机规格定为 **1080p30 / 6000 kbps / speed 1.01x**；想要 1080p60 必须换 OBS（推翻 ADR-0006）
   或换更强的捕获硬件。

配置：`--fps 30 --bitrate 6000k`（`--fps` 同时驱动 gdigrab 采集与编码）。

## 附录 C：待办与已推迟事项（2026-12-12）

| 事项 | 状态 | 说明 |
|---|---|---|
| 凭证轮换 | **已推迟（用户决定）** | OAuth 的 `clientId`/`refreshToken` 曾在本机终端输出中出现过。用户要求**等全部工作完成后再统一处理**，不要单独更换。届时二选一：撤销授权后重跑 `authorize-youtube.mjs`，或改为只用固定直播码（清空 `YOUTUBE_*`），因为固定码模式不需要 OAuth |
| 播放器侧人眼验收 | 待 24 小时 | YouTube 频道今日直播次数用尽，需次日确认 1080p60 实际观感 |
| L4 长稳 | 方案已设计，待批准排期 | 见 [ADR-0010](../decisions/0010-l4-longrun-segmentation.md)：单次长开播 + 故障后续跑，跨运行状态文件保证片边界不重置计数、停机计入可用性、开播次数有预算 |
| Linux / macOS 真机 | 待机器 | 目前只有 CI 与文档覆盖 |
| Bilibili 平台 | **冻结** | 账号粉丝量未达标，拿不到推流码；平台层健康信号来源也因此无法实测（ADR-0005 §6） |
| 无人值守登录（`/login`） | 方案已设计，待实测 | 见 [ADR-0011](../decisions/0011-unattended-login.md)：日志触发 + 键盘注入，人工模式为回退；密码只从环境变量读 |
| PR #4 转正 | 待用户决定 | 仍为 Draft、可合并 |

### 不要做的事

- 不要在未获批准前把真实玩家分配给另一个操作者的独立 camera player（生产安全门禁）。
- 不要把直播码、OAuth token、RCON 密码写入仓库、日志、截图或聊天。
- 不要为了「看起来更快」把 `-tune zerolatency` 加回来：它会关闭 B 帧和 lookahead，是同码率下发糊的主因。

---

## 附录 B10：2026-12-15 修复后真机复测（M2）

目标：验证 12-14 修复后的完整链路（`run.mjs` 启动客户端 → 进服 → 1080p30 窗口采集 + Stereo Mix → Live API），并固化配置。

最终通过的一大配置（`host.env.ps1`，本机私有）：

```powershell
$env:ORZMC_CLIENT_ARGS = "client -v 26.3 -u <camera-account> -s <server>"
$env:BROADCAST_ARGS = '--live-api --supervise --capture window --title "Minecraft*" --fps 30 --bitrate 6000k --privacy unlisted --ingest-proto rtmp --audio device --audio-device "Stereo Mix (Realtek(R) Audio)" --health-interval 30000'
$env:HOST_WINDOW_SIZE = "1920x1080"
```

结果（`game-test/out/m2/host-2026-12-15-run3.jsonl`，`summarize-jsonl`）：

| 指标 | 值 |
|---|---|
| 时长 | 204.5 s（含启动与收尾，推流约 150 s） |
| 采样 | 300 / 300 ok（100%） |
| 重启 | 0 |
| 平台健康 | 推流中 `good`×5（末次 `noData` 为停止前后瞬态），最终 `good` |
| 脱敏检查 | JSONL 与日志 0 命中 |

### 本轮暴露并修复的三个问题

| 现象 | 根因 | 修复 |
|---|---|---|
| 首次广播连续 6 次 `Error opening input file title=Minecraft 26.3`、耗尽重启预算 `given-up`，留下一个 `ready` 孤儿直播 | 主菜单标题在“进入服务器”瞬间变成 `Minecraft 26.3 - Multiplayer (...)`；`capture-ready` 探测在标题切换前通过，随后 ffmpeg 拿着旧标题启动 | `run.mjs`：客户端带 `-s/--server` 时先等窗口标题进入游戏态（`isInGameTitle`），再调整窗口/探测/起推；`broadcast` 把 `Error opening input file` 归类为 `capture-error`，立即交回宿主重新探测标题，不再空耗重启预算 |
| 复测 266 采样 100% ok 但 `health=noData`，报告判为平台未给健康数据 | 健康只在停止后查询一次，平台在停推数秒后即报 `noData/inactive`，结果依赖收尾时序 | Live 模式推流期间按 `--health-interval`（默认 60s）轮询 `liveStreams.healthStatus`（事件带 `phase=during`），停止后再读一次 `phase=final`；报告优先采用推流中的健康并通过 `healthStates` 展示分布 |
| `check-host` 报 `audio-device` 缺失（实际 Stereo Mix 可用） | `ffmpeg -list_devices` 把设备列表写到 stderr 且退出码为 0，旧 `execFileSync` 成功路径丢弃 stderr | `check-host.mjs` 改用 `spawnSync` 同时捕获 stderr |

### 结论与遗留

- 修复后 1080p30 真机链路一次通过；再启动无需人工介入（除服务器 `/login`，属 M3）。
- 遗留：播放器端人工确认 1080p30 观感；杀 ffmpeg / 杀客户端的故障注入需在下次开播窗口复验；
  上轮遗留的 `Hpmj5I0n22A`（unlisted，`ready`、无数据）与旧测试广播可在 Studio 或 API 清理。

### B10 补充：故障注入复验（2026-12-15）与标题时区

同一修复后的代码上完成完整故障注入（`game-test/out/m2/fault-2026-12-15b.jsonl`，415 采样 / 100% ok / 1 次推流重启 / 0 凭证命中）：

| 注入 | 时间线 | 结果 |
|---|---|---|
| 杀 ffmpeg | `session-exit(exit)` → `restart-scheduled` → 1s 后 `session-start`（attempt=2）→ 同一 broadcast `health=good` | PASS |
| 杀 Minecraft 客户端 | `game-monitor-ended(exited)` → 停推流并 `broadcast-completed` → 15s 后 `client-restart-scheduled` → `client-started` → 自动进服 → 新 broadcast `GNSlBDwFWY8` → `health=good` | PASS |
| 定时停止（`HOST_MAX_RUNTIME_MS`） | 两个 broadcast 均 `broadcast-completed`，最终 `health=good`，退出码 0 | PASS |

直播标题时区：默认标题此前用 UTC（如本地 20:29 显示为 `12:29`），已改为宿主本地时区
（`OrzMC window:... 2026-12-15 20:29`）；需要固定标题时仍可用 `--live-title` 覆盖。

> 认证状态备注（2026-12-15）：当日 `run3` 与部分历史运行中，客户端进服后服务器每 10 秒重复提示
> `请输入 /login <密码> 来登录`，账号处于未登录状态（画面仍可采集，但账号功能受限）；
> 人工在游戏窗口登录一次后 AuthMe session 生效，后续重启客户端在 session 有效期内不再提示。
> 这确认了 M3 自动登录是无人值守的必要环节；`login.js` 的提示匹配已按真实日志补齐。

### B10 补充：自动登录真机验证（2026-12-15）

账号与密码分别由环境变量管理：`ORZMC_ACCOUNT`（覆盖/追加客户端 `-u`）与 `ORZMC_LOGIN_PASSWORD`。

| 场景 | 期望 | 实测 |
|---|---|---|
| 正向（服务器要求 `/login`） | 日志命中提示 → 注入 `/login` → `登录成功` → 才开播 | `login-required → login-attempt×2 → login-ok → broadcast-started → health=good`；PASS（首次注入在世界加载期被丢弃，重试成功；证据 `game-test/out/m3/real-login-forced.jsonl`） |
| 错误密码 | 三次失败后阻止开播，不推登录界面 | `login-failed(attempts-exhausted) → login-blocked-broadcast`，无 `broadcast-started`，退出码 1；PASS（`game-test/out/m3/wrong-password.jsonl`） |
| 未配置密码且出现提示 | 阻止开播 | `login-failed(password-missing) → login-blocked-broadcast`；PASS |
| 人工回退 `ORZMC_REQUIRE_MANUAL_LOGIN=1` | 不注入键盘，等待人工登录成功后开播 | 接线测试 PASS（`game-test/out/m3/positive-manual.jsonl`） |

密码脱敏检查：JSONL、宿主日志、客户端日志均未出现密码值。

### B10 补充：L4 长稳状态与合并报告（2026-12-15，方案 C + Live API）

在 `host.env.ps1` 增加（示例）：

```powershell
$env:HOST_L4_STATE = "$env:TEMP\orzmc-l4-state.json"
$env:HOST_L4_RUN_ID = "l4-2026-12-20"     # 新运行可省略（默认按日期）
$env:HOST_PLANNED_HOURS = "72"
$env:HOST_L4_DAILY_LIMIT = "3"            # 预算上限 = 每日上限 × 天数（默认 3×3=9）
```

- 每个 broadcast 启动为一个 segment；结束时自动写入采样统计、平台健康与 `broadcastId`。
- 崩溃/强杀：下次启动把未闭合 segment 关闭为 `unknown`；停机时间不计入累计在线。
- 计划窗口到期后不会再启动新 broadcast（退出码 0）；重启预算耗尽则拒绝开播（退出码 1，L4 判失败）。
- 每个分段使用独立的 `HOST_OUT` 文件（如 `broadcast-<n>.jsonl`），结束后用状态文件合并：

```bash
node streaming/broadcast/scripts/summarize-jsonl.mjs --merge "$TEMP/orzmc-l4-state.json" \
  broadcast-1.jsonl broadcast-2.jsonl
```
