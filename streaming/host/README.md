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
| `ORZMC_ACCOUNT` | 空 | 摄像机账号（用户名）。设置后会覆盖 `ORZMC_CLIENT_ARGS` 里的 `-u/--username`；若没有用户名参数则自动追加 `-u <账号>`。**推荐单独用它管理账号** |
| `ORZMC_LOGIN_PASSWORD` | 空 | 服务器 `/login` 密码（AuthMe 等）。只从环境变量读取，不写 argv/日志/子进程；未配置且服务器要求登录时会阻止开播 |
| `ORZMC_CLIENT_ARGS` | `client -v 26.3 -u <camera-account>` | 其余启动参数（版本、服务器地址、内存等）；占位符未替换且未设置 `ORZMC_ACCOUNT` 时会拒绝启动。`-s`/`--server` 需要 orzmc ≥ 2.19.0（缺省端口 25565，可用 `host:port`） |
| `BROADCAST_ARGS` | `--live-api --supervise --capture window --title "Minecraft*" --fps 30 --bitrate 6000k --privacy unlisted` | 传给推流 CLI |
| `CLIENT_READY_DELAY_MS` | `30000` | 客户端启动后等待多久再开始推流（离线登录 + 进服） |
| `CLIENT_RESTART_DELAY_MS` | `15000` | 客户端重启前的等待 |
| `BROADCAST_RESTART_DELAY_MS` | `5000` | 推流重启前的等待 |
| `MAX_CLIENT_RESTARTS` | `5` | 30 分钟窗口内允许的客户端重启次数，超过则退出（交给外层拉起） |
| `HOST_OUT` | 空 | 可选：把 runner 事件写成 JSONL |
| `ORZMC_CLIENT_LOG` | 空 | 客户端日志路径；默认推导 `~/minecraft/versions/<版本>/client/logs/latest.log` |
| `YOUTUBE_CLIENT_ID` / `_SECRET` / `_REFRESH_TOKEN` | 空 | Live API 模式需要（见 [BYO 配置](../../docs/operations/byo-oauth-setup.md)） |
| `BROADCAST_INGEST_URL` | 空 | 只推固定码时使用；Live API 模式不需要 |

`ORZMC_CLIENT_ARGS` 用**参数数组**（不是 shell 字符串），支持引号：

```bash
export ORZMC_CLIENT_BIN=orzmc
export ORZMC_ACCOUNT='camera_bot'
export ORZMC_CLIENT_ARGS='client -v 26.3 -s example.org'
export ORZMC_LOGIN_PASSWORD='<本机填写，不要入库>'
```

> 账号（`ORZMC_ACCOUNT`）与密码（`ORZMC_LOGIN_PASSWORD`）分开管理，方便换账号或轮换密码而不改启动参数。
> 离线模式下**用户名就是账号身份**：请使用专用摄像机账号，不要用玩家账号。
> 服务器地址用 `ORZMC_CLIENT_ARGS` 里的 `-s/--server <host>[:port]`；`ORZMC_ACCOUNT` 优先于参数里的 `-u/--username`。

## 2.4 `orzmc client` 是启动器，不是游戏进程

`orzmc client` 拉起 JVM 后会**自己以 0 退出**。因此 `run.mjs` 不把启动器退出当成客户端崩溃，而是：

1. 等待启动器退出（非 0 视为启动失败）；
2. 轮询真正的游戏进程（Windows：`java` + 窗口标题 `Minecraft*`；Linux/macOS：`pgrep -f net.minecraft.client.main.Main`）；
3. 游戏进程消失才视为客户端结束，并据此重启。

否则会出现「启动器退出 → 误判崩溃 → 反复重启 → 多个客户端实例」的循环。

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

凭证相关（不需要重新授权时，先自检）：

```powershell
# 只读检查：验证 host.env.ps1 里的 client id/secret/refresh token
powershell -ExecutionPolicy Bypass -File streaming\broadcast\scripts\check-auth-from-env.ps1

# 需要新的 refresh token 时（从 host.env.ps1 读取 client id/secret）
powershell -ExecutionPolicy Bypass -File streaming\broadcast\scripts\authorize-from-env.ps1
```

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

## 7. 自动进服（orzmc ≥ 2.19.0）

上游已支持直接联机（需求记录在 [OrzMC/OrzMC#337](https://github.com/OrzMC/OrzMC/issues/337)）：

```bash
orzmc client -v 26.3 -u <camera-account> -s <server>[:port]
orzmc client -v 26.3 -u <camera-account> -s <server> --connect-mode legacy   # 旧版逃生
```

实测（Windows 11 / 26.3 / 2.19.0）：启动后约 25 秒自动进入服务器，无需任何点击。

### 窗口标题会自动跟随

进服前后窗口标题不同（`Minecraft 26.3` → `Minecraft 26.3 - Multiplayer (3rd-party Server)`），
而 gdigrab 的 `title=` 是精确匹配。因此 Windows 下 `run.mjs` 会在**每次启动推流前**重新探测
当前 Minecraft 窗口标题，并用它替换 `BROADCAST_ARGS` 里的 `--title` 回退值：

```json
{"type":"host-event","event":"capture-title","source":"detected","title":"Minecraft 26.3 - Multiplayer (3rd-party Server)"}
```

其他平台（Linux/macOS）或探测失败时，使用 `BROADCAST_ARGS` 里配置的 `--title`。
仍不放心时可以直接用 `--capture desktop`（整屏捕获，不依赖标题）。

注意：`-s` 只解决「进服」。若服务器要求 `/login`（AuthMe 等），仍需：

- 服务器侧给该账号配置自动登录/免登录（本次不采用），或
- 人工登录一次（AuthMe 的 session 在有效期内重进免登录，实测有效，但会过期）

因此无人值守的剩余风险是 **session 过期后需要重新 /login**。

## 8. 自动登录门禁（ADR-0011，必须先登录再开播）

服务器要求 `/login`（AuthMe 等）时，宿主要在**开始推流之前**完成登录；未登录或登录失败时
**不得开播**，避免登录提示甚至输入的密码出现在直播画面里。门禁实现在 `startBroadcast` 之前，
每次客户端重启都会重新执行。

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `ORZMC_LOGIN_PASSWORD` | 空 | 摄像机账号密码。只从环境变量读，不写 argv/日志/事件；不会传给客户端与 ffmpeg 子进程 |
| `ORZMC_CLIENT_LOG` | 自动推导 | 客户端 `latest.log` 路径；默认 `~/minecraft/versions/<版本>/client/logs/latest.log` |
| `ORZMC_REQUIRE_MANUAL_LOGIN` | `0` | 设为 `1` 时不注入键盘，等待人工登录成功后再开播（回退方案 D） |
| `ORZMC_LOGIN_PROMPT_GRACE_MS` | `6000` | 进服后等待登录提示出现的窗口；没有提示视为无需登录 |
| `ORZMC_LOGIN_TIMEOUT_MS` | `60000` | 自动登录总超时 |
| `ORZMC_LOGIN_MANUAL_TIMEOUT_MS` | `600000` | 人工登录等待超时 |

流程与事件：

1. 客户端启动 → 自动进服 → 宿主等待游戏态标题 → 读取 `latest.log` 自本次启动的内容。
2. 命中登录提示（`请输入 /login <密码> 来登录` 等）→ 写 `login-required`。
3. 有密码时调用 `scripts/send-login.ps1`：从环境变量取密码，用 `SendInput` 向游戏窗口输入
   `/login <密码>`（密码不经命令行参数）；`login-attempt` 最多 3 次。
4. 见到 `登录成功` → `login-ok` → 才开始检测可抓取窗口并启动推流。
5. 没有配置密码且出现提示 → `login-failed reason=password-missing`，打印 `login-blocked-broadcast` 并停止，
   **不启动推流**；`ORZMC_REQUIRE_MANUAL_LOGIN=1` 时等待人工登录成功。
6. 提示一直不出现（无需登录的服务器）→ `login-not-required`，正常开播。

安全约定：`ORZMC_LOGIN_PASSWORD` 只保存在宿主进程环境里；`run.mjs` 启动客户端与推流子进程时会
删除该变量；`send-login.ps1` 不打印也不写盘。`host.env.ps1` 已被 gitignore，密码写在那里即可：

```powershell
$env:ORZMC_LOGIN_PASSWORD = "你的摄像机账号密码"
```

> 键盘注入依赖已登录的桌面前台会话；agent/服务会话下 Windows 可能忽略注入，需要在真实桌面会话验证。

## 9. L4 长稳状态（ADR-0010 方案 C + Live API）

设置 `HOST_L4_STATE` 后启用跨运行状态文件；不设置时行为与以前完全一致。

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `HOST_L4_STATE` | 空 | 状态文件路径（如 `%TEMP%\orzmc-l4-state.json`）；设置即启用 |
| `HOST_L4_RUN_ID` | 按日期生成 | 新运行的 runId；复用已有状态文件时必须与文件里的 runId 一致 |
| `HOST_PLANNED_HOURS` | `72` | 计划时长；到期后不再启动新 broadcast（退出码 0） |
| `HOST_L4_DAILY_LIMIT` | `3` | 每日开播次数上限；重启预算 = 上限 × 天数（72h 默认 9） |

行为：
- 每个 broadcast 启动为一个 segment；结束时从 `HOST_OUT` JSONL 切片聚合采样、平台健康、`broadcastId`、`capture` 并原子写盘。
- 宿主被强杀留下的未闭合 segment 在下次启动时关闭为 `unknown` 并记录 `unclosed-segment` 故障。
- 重启预算耗尽 → `l4-budget-exhausted`，拒绝启动广播（退出码 1，L4 判失败）。
- 事件：`l4-state-created` / `l4-state-loaded` / `l4-segment-begin` / `l4-segment-end` / `l4-unclosed-closed` / `l4-window-elapsed` / `l4-budget-exhausted`。

长跑时给每个 segment 使用独立的 JSONL（或统一 `HOST_OUT` 也兼容，统计按 segment 起始偏移切片），结束后：

```bash
node streaming/broadcast/scripts/summarize-jsonl.mjs --merge <state.json> segment1.jsonl segment2.jsonl
```

输出包含 runId、计划/累计在线、可用性、重启预算、结论、逐段起止时间/结束原因/采样/平台健康/broadcastId、观察到的故障，以及各分段 JSONL 报告。

## 10. 掉线期间的直播连续性（standby 画面）

宿主把**广播进程**与**客户端生命周期**解耦：整场运行只有一个 broadcast 进程，客户端掉线/重启时通过控制文件切换输入源，而不是停推流重开：

1. 进入游戏并登录成功 → 控制文件写 `{ mode: "game", title: "<游戏窗口标题>" }`。
2. 客户端日志命中掉线行（`Client disconnected with reason` 等）→ **立即**写 `{ mode: "standby", image: "<standby image>" }`，
   推流切到 1080p 重连提示图（`streaming/broadcast/assets/reconnecting-1080p.png`），RTMP 会话不中断。
3. 20 秒内客户端回到游戏 → 切回游戏窗口；否则重启客户端 → 重新进服 → 登录门禁 → 抓取探测通过 → 切回新窗口标题。
4. 切源时 ffmpeg 会重启一次输入（约 1–2 秒空档），期间同一广播/同一观看链接保持。

相关配置：
- `HOST_STANDBY_IMAGE`：可选，覆盖默认 standby 图路径。
- broadcast CLI 新增 `--control-file <file>` 与 `--capture image --path <png>`（由宿主自动使用）。
- supervisor 对 `source-changed` 立即重启 ffmpeg，不消耗重启预算；L4 segment 跟随广播进程，所以客户端掉线不会新增 segment 或消耗广播次数。
- 适用于固定直播码与 Live API 两种模式（Live API 的 live session 不退出，不再新建广播）。

## 11. 直播中调整窗口大小

问题根因：`gdigrab` 在开始抓取时就固定了窗口缓冲区的尺寸；直播中把窗口改大/改小后，新画面仍写入旧尺寸的缓冲区，
会出现裁剪、旧画面残留在边缘、不同尺寸区域拼接等错乱效果；同时编码器输出分辨率也会在会话中变化，平台/播放器不友好。

处理方式（已实现）：

1. **固定输出画布**：宿主为推流参数自动补 `--output-size <W>x<H>`（取 `HOST_OUTPUT_SIZE`，否则 `HOST_WINDOW_SIZE`，否则 `1920x1080`）。
   broadcast CLI 的 `-vf` 变为 `scale=W:H:force_original_aspect_ratio=decrease,pad=W:H:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`，
   无论抓到的窗口多大/什么比例，编码输出始终保持 `WxH`（等比缩放 + 黑边）。
2. **窗口尺寸监听**：宿主启动 `scripts/watch-window.ps1` 轮询 Minecraft 客户区尺寸；一旦检测到变化，
   通过控制文件递增 `generation` 让广播进程**只重启 ffmpeg 采集输入**（同一广播/同一 RTMP 会话，约 1–2 秒空档），
   以新的窗口尺寸重新建 gdigrab 缓冲区，随后继续固定画布输出。

验证（本地 RTMP 回环）：直播中把窗口从 `1280x720` 调到 `800x600` → `window-size-changed → capture-refresh → source-switch`
→ 采样恢复健康；广播进程仍只启动 1 次（不新建广播/不切段）。固定画布滤镜另行验证输出恒为 1920x1080。
