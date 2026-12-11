# 直播机验收清单（任何平台 / 任何部署方）

更新日期：2026-12-11  
适用：Windows / Linux / macOS 的受控机器。每个步骤都给出**命令、期望输出、失败判据、要保存的证据**。  
关联：[BYO OAuth 配置](byo-oauth-setup.md)、[无人值守运行手册](unattended-broadcast-runbook.md)

---

## 0. 环境自检（必须先通过）

> Windows 注意：必须在**已登录的桌面会话**里运行。Session 0（服务/远程）中进程能启动但
> 抓不到窗口，`check-host` 会报 `interactive-session` FAIL。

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
