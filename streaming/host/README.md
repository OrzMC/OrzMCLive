# 无人值守宿主编排（客户端 + 推流）

一个进程同时看住两件事：

```
Minecraft 客户端（离线模式 / orzmc 工具）
   └─ 直播推流（node streaming/broadcast/src/cli.js --live-api --supervise …）
```

`run.mjs` 负责两者的启动顺序与重启策略；推流内部的 ffmpeg 重试由 supervisor 负责，
两层的职责不重叠。

## 1. 为什么需要这一层

| 故障 | 谁来处理 |
|---|---|
| ffmpeg 崩溃 / 网络抖动 | 推流内 supervisor（退避重连，复用同一 broadcast） |
| 客户端崩溃 / 被踢出 | `run.mjs`：停推流 → 重启客户端 → 等待就绪 → 重新开始推流 |
| 推流进程整体结束 | `run.mjs`：保留客户端，只重启推流 |
| 机器重启 | systemd / 计划任务 / launchd 拉起 `run.mjs` |

**耦合点**：客户端重启后窗口会消失，所以必须先停推流再重启客户端，否则抓屏会失败。

## 2. 配置（环境变量，三平台一致）

| 变量 | 默认 | 说明 |
|---|---|---|
| `ORZMC_CLIENT_BIN` | `orzmc` | 客户端可执行文件 |
| `ORZMC_CLIENT_ARGS` | `client -v 26.3 -u <camera-account>` | 启动参数；**必须填自己的账号**，占位符未替换时会拒绝启动 |
| `BROADCAST_ARGS` | `--live-api --supervise --capture window --title "Minecraft*" --fps 30 --bitrate 6000k --privacy unlisted` | 传给推流 CLI |
| `CLIENT_READY_DELAY_MS` | `25000` | 客户端启动后等待多久再开始推流（离线登录 + 进服） |
| `CLIENT_RESTART_DELAY_MS` | `15000` | 客户端重启前的等待 |
| `BROADCAST_RESTART_DELAY_MS` | `5000` | 推流重启前的等待 |
| `MAX_CLIENT_RESTARTS` | `5` | 30 分钟窗口内允许的客户端重启次数，超过则退出（交给外层拉起） |
| `HOST_OUT` | 空 | 可选：把 runner 事件写成 JSONL |
| `YOUTUBE_CLIENT_ID` / `_SECRET` / `_REFRESH_TOKEN` | 空 | Live API 模式需要（见 [BYO 配置](../../docs/operations/byo-oauth-setup.md)） |
| `BROADCAST_INGEST_URL` | 空 | 只推固定码时使用；Live API 模式不需要 |

`ORZMC_CLIENT_ARGS` 用**参数数组**（不是 shell 字符串），支持引号：

```bash
export ORZMC_CLIENT_BIN=orzmc
export ORZMC_CLIENT_ARGS='client -v 26.3 -u camera_bot'
```

> 离线模式下**用户名就是账号身份**：请使用专用摄像机账号，不要用玩家账号。
> 如果目标服务器需要显式地址且 `orzmc` 支持 `--server`，把 `--server <host>` 一并写进 `ORZMC_CLIENT_ARGS`；
> 若不支持，请在 `orzmc` 自己的配置里设置服务器地址。

## 2.5 必须从桌面会话运行（Session 0 会抓不到画面）

Windows 服务/远程会话（Session 0）里进程能启动、窗口却不存在，`gdigrab` 只会得到空白。
`check-host.mjs` 会把它列为阻塞项：

```
[FAIL] interactive-session running in Session 0 (non-interactive service session)
```

处理：**在已登录的桌面上**打开终端运行，或直接双击
`streaming/host/scripts/run-local.cmd`（会自动跑环境检查并读 `host.env.ps1`）。

## 3. 手动试跑（先确认客户端能进服）

```bash
# 1) 先单独确认客户端可以进入服务器
orzmc client -v 26.3 -u camera_bot

# 2) 再交给 runner 托管（会自己启动客户端）
export ORZMC_CLIENT_ARGS='client -v 26.3 -u camera_bot'
export YOUTUBE_CLIENT_ID=... YOUTUBE_CLIENT_SECRET=... YOUTUBE_REFRESH_TOKEN=...
node streaming/host/scripts/run.mjs
```

窗口标题不匹配时会看到连续的 `no-frames-captured`。确认实际标题：

- Windows：`Get-Process | Where-Object { $_.MainWindowTitle } | Select-Object MainWindowTitle`
- 或直接用 `--capture desktop` 抓整屏，避开标题匹配问题

## 4. 平台托管

### Linux（systemd）

```bash
sudo cp streaming/host/platforms/linux/orzmc-broadcast.service /etc/systemd/system/
sudo cp streaming/host/platforms/linux/broadcast.env.example /etc/orzmc/broadcast.env
sudo chmod 600 /etc/orzmc/broadcast.env   # 填好环境变量后再启动
sudo systemctl daemon-reload
sudo systemctl enable --now orzmc-broadcast
journalctl -u orzmc-broadcast -f
```

### Windows（计划任务）

```powershell
powershell -ExecutionPolicy Bypass -File streaming\host\platforms\windows\install-task.ps1 `
  -RepoRoot "E:\dev\OrzMCLive" -EnvFile "E:\dev\OrzMCLive\host.env.ps1"
```

`host.env.ps1` 示例（不要提交到仓库）：

```powershell
$env:ORZMC_CLIENT_ARGS="client -v 26.3 -u camera_bot"
$env:YOUTUBE_CLIENT_ID="..."
$env:YOUTUBE_CLIENT_SECRET="..."
$env:YOUTUBE_REFRESH_TOKEN="..."
```

### macOS（launchd）

```bash
cp streaming/host/platforms/macos/com.orzmc.broadcast.plist ~/Library/LaunchAgents/
launchctl load ~/Library/LaunchAgents/com.orzmc.broadcast.plist
```

plist 里的环境变量填在 `EnvironmentVariables` 中；日志在 `/tmp/orzmc-broadcast.log`。

## 5. 验收

```bash
# 环境
node streaming/broadcast/scripts/check-host.mjs

# 运行中的证据（HOST_OUT 指向的文件）
node streaming/broadcast/scripts/summarize-jsonl.mjs /tmp/host.jsonl
```

按 [直播机验收清单](../../docs/operations/host-acceptance-checklist.md) 逐步验证：画面 → 声音 →
Live API 开播 → 杀 ffmpeg 观察重连 → 杀客户端观察「重启客户端→重启推流」。

## 6. 设计取舍

- **不使用 shell**：`ORZMC_CLIENT_ARGS` 由 `splitArgs()` 解析成 argv，配置值不会变成 shell 命令。
- **不写死服务器/账号**：全部来自环境变量，仓库里只有占位符。
- **两层监督**：客户端层（本目录）与推流层（`streaming/broadcast/supervisor.js`）分离，
  推流崩溃不需要重启客户端，客户端崩溃必须重启推流。
- **不做进程探活**：不轮询窗口/进程，靠"子进程退出 + 推流采样失败"驱动，避免平台差异与误判。

## 7. 已知上游限制：`orzmc` 暂不支持直接联机

当前 `orzmc client` 没有 `--server/-s` 选项，客户端启动后停在主菜单，需要人工点击
「多人游戏 → 服务器 → 加入」。这使完全无人值守还差一步。

已向上游提交需求：[OrzMC/OrzMC#337](https://github.com/OrzMC/OrzMC/issues/337)
（`client: 支持 --server/-s 启动后直接联机`）。可行性与建议实现已在该 issue 中给出：

- `build_launch_command(extra_game=...)` 已支持追加游戏参数，改动面很小
- 26.3 的 `Main.class` 确认存在 `quickPlayMultiplayer` / `quickPlayPath`（1.20+ 官方启动器路径）
- 新版没有独立 `--port`，端口需写成 `host:port`
- 离线服务器可能仍需要 `/login`，与该选项无关

在上游支持前，进入服务器的可行方式：

1. 人工点击（当前方式）
2. 客户端启动后在 GUI 上做 UI 自动化（不稳定；本次实测中键盘注入在受限环境被拦截）
3. 服务器侧为该账号配置免登录 / 自动登录（AuthMe 等），需要服务器管理员决定
