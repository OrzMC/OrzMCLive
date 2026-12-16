# 无人值守直播运行手册（YouTube 单平台 / ffmpeg）

更新日期：2026-12-15
状态：L2 已验证（本地回环）；真实 YouTube 推流等待 stream key 与直播机信息  
关联：[ADR-0006](../decisions/0006-capture-and-push-route.md)、[P1 验证计划](../architecture/p1-streaming-validation.md)

## 0. 相关文档

- [BYO OAuth 配置指南](byo-oauth-setup.md)：每个部署方自建 Google Cloud 项目
- [直播机验收清单](host-acceptance-checklist.md)：环境自检 → 画面 → 声音 → Live API → 重启 → 长稳
- [宿主编排（客户端 + 推流）](../../streaming/host/README.md)：三平台托管与重启策略
- 自检：`node streaming/broadcast/scripts/check-host.mjs`
- 出报告：`node streaming/broadcast/scripts/summarize-jsonl.mjs <broadcast.jsonl>`

## 1. 组成

```
Minecraft 客户端（摄像机账号，持续渲染）
        │ 窗口画面
        ▼
supervisor（node streaming/broadcast/src/cli.js --supervise）
        │ 拉起 / 监控 / 退避重启
        ▼
ffmpeg（采集 + H.264/AAC 编码 + RTMPS 推流）
        │
        ▼
YouTube Live（持久直播流，自动开始）
```

去掉 OBS 后依赖只剩 **Minecraft 客户端 + ffmpeg + supervisor**。

## 2. 一次性准备（YouTube 侧）

1. 频道开启直播功能（新频道可能需要等待 24 小时）。
2. 在 YouTube Studio 创建一个**持久直播流（reusable stream）**，设置：
   - 延迟模式：低延迟（或按需）
   - 自动开始：开启（推流到达即开始播出）
   - 分辨率 / 帧率 / 码率：与 §3 的编码参数**保持一致**
3. 复制 **stream key**，拼成完整推流地址：

```
BROADCAST_INGEST_URL=rtmps://a.rtmps.youtube.com/live2/<stream key>
```

4. 把该值写入机器的环境变量或密钥管理，**不要**写进仓库、配置样例或日志。

## 3. 直播机构建

```bash
node --version          # 需要 >= 22
ffmpeg -version         # 需要 libx264 + flv/rtmps 支持

cd streaming/broadcast
node src/cli.js --dry-run --capture window --title "Minecraft*" --fps 30 --bitrate 6000k
```

先看 dry-run 输出确认参数（stream key 已脱敏），再执行：

```bash
export BROADCAST_INGEST_URL="rtmps://a.rtmps.youtube.com/live2/<key>"
node src/cli.js --supervise \
  --capture window --title "Minecraft*" \
  --fps 30 --bitrate 6000k \
  --out /var/log/orzmc/broadcast.jsonl
```

采集方式：

| 场景 | 参数 |
|---|---|
| Windows 抓游戏窗口 | `--capture window --title "Minecraft*"` |
| 全屏抓取（避免窗口遮挡） | `--capture desktop` |
| Linux（Xvfb 或真实 X） | `--capture desktop`（内部用 `x11grab`） |
| 链路演练（不接游戏） | `--capture lavfi --audio lavfi` |

## 4. 进程托管

### Linux（systemd）

```ini
[Unit]
Description=OrzMC camera broadcast
After=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/orzmc/OrzMCLive
EnvironmentFile=/etc/orzmc/broadcast.env      # 含 BROADCAST_INGEST_URL，权限 600
ExecStart=/usr/bin/node streaming/broadcast/src/cli.js --supervise --capture desktop --fps 30 --bitrate 6000k --out /var/log/orzmc/broadcast.jsonl
Restart=always
RestartSec=5
KillSignal=SIGTERM

[Install]
WantedBy=multi-user.target
```

### Windows（NSSM 或计划任务）

- NSSM：`nssm install OrzMCBroadcast "C:\Program Files\nodejs\node.exe" "streaming\broadcast\src\cli.js" --supervise --capture window --title "Minecraft*"`
- 环境变量通过 NSSM 的 Environment 页注入 `BROADCAST_INGEST_URL`
- 或计划任务：触发器=开机，操作=上述命令行，勾选“失败时重新启动”

> 注意：`--capture window` 要求游戏窗口未被遮挡；若无法保证，用 `--capture desktop` 并让直播机专用于游戏。

## 5. 监督器行为（已实现）

| 情况 | 行为 |
|---|---|
| ffmpeg 正常退出（`--max-runtime` 到期） | `completed`，退出码 0，不重启 |
| ffmpeg 崩溃或推流断开 | 指数退避 + 抖动后重启（1s→2s→4s…，上限 30s） |
| 连续 N 个 `degraded` 采样 | 主动重启会话（`--degraded-restart`，默认 3） |
| 重启预算耗尽（默认 5 次 / 5 分钟窗口） | `given-up`，退出码 2（交给外层 systemd/NSSM 处理并告警） |
| 收到 SIGINT/SIGTERM | 停止当前会话，不再重启，退出码 0 |

采样与事件写入同一 JSONL：

```json
{"type":"sample","at":"...","layer":"broadcast","encoding":{...},"transport":{...},"verdict":{"status":"ok","reasons":[]}}
{"type":"supervisor-event","at":"...","event":"restart-scheduled","attempt":2,"delayMs":1666,"reason":"exit","restartsInWindow":2}
```

## 6. 本地验证（不需要 stream key、不出公网）

```bash
cd streaming/lab && ./local-recovery.sh
```

脚本会在 `127.0.0.1:19354` 起接收端，推流 3 秒后切断接收端，8 秒后恢复，然后断言：

- 出现两次 `restart-scheduled`（退避 801ms、1666ms）
- 恢复后重新出现 `status=ok` 采样
- 最终 `completed`，退出码 0

## 7. 故障处理表

| 现象 | 可能原因 | 处理 |
|---|---|---|
| `ffmpeg exited with code -138`（`Error opening output file`） | 网络不通 / 推流地址错误 / 直播流未创建 | 检查 `BROADCAST_INGEST_URL` 与 Studio 中的持久流；确认自动开始已开启 |
| `code -10054`（`Error writing trailer`） | 平台侧断开（网络抖动、平台限流） | supervisor 会自动重连；若频繁出现，检查上行带宽与平台风控 |
| `verdict=not-pushing` 且立即重启 | 采集源不可用（窗口不存在/被遮挡） | 检查游戏窗口标题；改用 `--capture desktop` |
| `degraded` 且原因 `no-frames-captured` / `low-fps` | 客户端掉帧、CPU 不足、窗口最小化 | 关闭窗口最小化、降低分辨率/帧率、检查 CPU |
| `given-up` 退出码 2 | 连续失败超过预算 | 看 JSONL 中 `reason` 与 ffmpeg stderr；修复后重启服务 |
| 推流正常但观众看不到 | 平台侧未开播 / 直播流未绑定 | 用 `streaming/viewer` 探测播放地址；核对 Studio 的直播状态 |

## 8. 无人值守仍缺的环节（待输入或待实现）

| 环节 | 状态 |
|---|---|
| Minecraft 客户端自动登录并进入服务器 | 自动进服已由 `orzmc client -s` 支持；`/login` 门禁已实现（ADR-0011，必须先登录成功再开播），需在 `host.env.ps1` 配置 `ORZMC_LOGIN_PASSWORD`，待直播机正向实测 |
| 客户端崩溃自动重启 | 可交给 systemd/NSSM 的进程守护，但需确定启动命令 |
| 告警通道（webhook/邮件） | 未实现；当前只有退出码与 JSONL |
| YouTube Live API 自动建流/自动切换 | 已实现（`--live-api`：建流、绑定、自动开播、完成、健康读取、清理） |
| 观众端自动探测 | `streaming/viewer` 已可手工执行；定时接入待 D-04 决策 |

## 9. L3 冒烟尝试记录（2026-12-11）

### L3 真实推流冒烟：PASS（2026-12-11，GitHub Actions runner）

[Run #48746316409](https://github.com/OrzMC/OrzMCLive/actions/runs/48746316409)（`workflow_dispatch` 之外的路径触发，见下）

| 指标 | 结果 |
|---|---|
| 推流时长 | 60.27 秒（`outTimeMs=60267`），采样间隔 0.5 秒 |
| 健康采样 | 118 个 `ok` / 1 个 `degraded`（首个采样 `no-frames-captured`，属启动瞬态） |
| 累计发送 | 6,166,003 字节（约 6.2 MB） |
| 丢帧 | 0 |
| 退出码 | 0（`--max-runtime` 到期干净结束） |
| 密钥泄漏 | 0（日志与 artifact 中均未出现 key） |

结论：**RTMPS 会话建立、持续推流、进度采样与干净结束均成立**；YouTube 侧接受了该推流（否则 ffmpeg 会在数秒内以 RTMP 错误退出）。
本次使用 `--capture lavfi` 测试图案，尚未验证 Minecraft 画面采集（CI 无游戏客户端），那一步需在直播机执行。

### L3 桌面捕获冒烟：PASS（2026-12-11，Linux/Xvfb）

[Run #48749522082](https://github.com/OrzMC/OrzMCLive/actions/runs/48749522082)

| 指标 | 结果 |
|---|---|
| 采集 | `--capture desktop` → `x11grab` on `DISPLAY=:99`（Xvfb 1280x720，ffplay 测试图案作为窗口内容） |
| 时长 | 60.0 秒（`outTimeMs=60000`） |
| 健康采样 | 112 `ok` / 4 `degraded`（4 个均为启动瞬态） |
| 实际帧率 | 30.13–30.14 fps（目标 30） |
| 累计发送 | 5,086,596 字节（≈5.1 MB） |
| 丢帧 | 1（60 秒内） |
| 退出码 | 0 |
| 密钥泄漏 | 0 |

结论：**Linux 下的屏幕捕获 → 编码 → RTMPS 推流** 全链路可用；同时修掉了原实现的
Linux 缺陷（旧代码把字面量 `desktop` 交给 `x11grab`，永远无法工作；现在使用 `$DISPLAY`）。

### L3 画面 + 音频冒烟：PASS（2026-12-11）

[Run #48751273174](https://github.com/OrzMC/OrzMCLive/actions/runs/48751273174)

| 指标 | 结果 |
|---|---|
| 采集 | `--capture desktop`（Xvfb/x11grab）+ `--audio lavfi`（合成音轨，验证 AAC 与 `-map` 映射） |
| 时长 | 45.0 秒（`outTimeMs=45000`） |
| 健康采样 | 83 `ok` / 7 `degraded`（启动瞬态） |
| 实际帧率 | 30.14 fps |
| 累计发送 | 4,467,238 字节（≈4.5 MB） |
| 丢帧 | 0 |
| 退出码 | 0 |

结论：**视频轨 + 音频轨同时推流**被 YouTube 接受，`-map 0:v:0 -map 1:a:0` 与 AAC 128k/48k 生效。
真实系统声音（Stereo Mix / VB-Cable / pulse monitor / BlackHole）需在直播机验证，因为 CI runner 没有音频设备。

### 三平台采集参数（已实现并单测覆盖）

| 平台 | `--capture desktop` | `--capture window` | 备注 |
|---|---|---|---|
| Windows | `gdigrab -i desktop` | `gdigrab -i title="Minecraft*"` | 窗口捕获仅 Windows |
| Linux | `x11grab -i $DISPLAY`（可加 `videoSize`） | 不支持（会明确报错） | 需 X/Wayland 或 Xvfb |
| macOS | `avfoundation -i 1:none` | 不支持（会明确报错） | 屏幕索引用 `ffmpeg -f avfoundation -list_devices true -i ""` 确认 |

### 本地推流：被网络阻断（不是 key 的问题）

| 检查 | 结果 |
|---|---|
| TCP `a.rtmps.youtube.com:443` / `:1935` | 可建立连接 |
| TLS 1.3 握手（`servername=a.rtmps.youtube.com`） | 成功 |
| 实际 RTMP 推流（`-f flv rtmps://…`） | 编码 3 帧后停滞，ffmpeg 报 `[tls] The specified session has been invalidated for some reason` + `I/O error`，29 秒后失败 |

结论：TLS 层能通，但进入数据阶段后被中间设备/网络策略重置，属出口网络限制，**不能据此判断 stream key 是否有效**。

### GitHub Actions：`workflow_dispatch` 的默认分支限制

`streaming-yt-smoke.yml` 已在特性分支就绪，但 GitHub 只允许从**默认分支**（`main`）注册并触发
`workflow_dispatch` 工作流；对特性分支调用返回 `HTTP 404: workflow not found on the default branch`。

按仓库规则不擅自合并 PR 或改动默认分支，因此该工作流当前无法触发。可行路径只有两条：

1. 在**能访问 YouTube 的机器**（直播机或任何可出网主机）上直接运行 CLI（见下）；
2. 由 Owner 明确授权把该 workflow 推到 `main` 后再手动触发（secret 已配置为 `BROADCAST_INGEST_URL`）。

### 在直播机上执行（推荐，最快的真实证据）

Windows PowerShell：

```powershell
cd <repo>\streaming\broadcast
$env:BROADCAST_INGEST_URL = "rtmps://a.rtmps.youtube.com/live2/<stream key>"
node src/cli.js --execute --capture lavfi --audio lavfi --fps 30 --bitrate 2500k `
  --max-runtime 60 --degraded-restart 10 --out samples.jsonl
```

Linux/macOS：

```bash
cd <repo>/streaming/broadcast
export BROADCAST_INGEST_URL="rtmps://a.rtmps.youtube.com/live2/<stream key>"
node src/cli.js --execute --capture lavfi --audio lavfi --fps 30 --bitrate 2500k \
  --max-runtime 60 --degraded-restart 10 --out samples.jsonl
```

通过判据：

- `samples.jsonl` 持续出现 `"status":"ok"`（不是 `degraded`/`not-pushing`）
- `transport.outTimeMs` 递增、`transport.totalSizeBytes` 增长
- 退出码 0（`--max-runtime` 到期干净结束）
- YouTube Studio 中该直播流显示"正在接收数据"

之后把 `--capture lavfi` 换成真实画面：

- Windows：`--capture window --title "Minecraft*"`
- 全屏/无遮挡：`--capture desktop`

### 密钥处置

stream key 一旦出现在聊天、工单或截图中，就应视为已暴露：测试完成后立即在 YouTube Studio
重置该持久流的密钥，并用 `gh secret set BROADCAST_INGEST_URL` 更新仓库 secret（不要把新密钥贴到聊天里）。

## 10. 能否直接用 GitHub 托管 runner 当直播机？

**验证可以，生产不行。** 详见 [ADR-0008](../decisions/0008-broadcast-host-options.md)。

已用它完成的事：

- 测试图案推流 60.27 秒（Run #48746316409）
- Linux Xvfb 桌面捕获推流 60.0 秒 / 30.13fps（Run #48749522082）

不能用于长期开播的原因：

| 限制 | 后果 |
|---|---|
| 单 job 最长 6 小时 | 无法覆盖 72h 长稳，直播需要反复重启 |
| 每次是新虚拟机、结束即销毁 | 客户端与 ffmpeg 每次重装，状态不保留 |
| 无 GPU | Minecraft 只能软件渲染，帧率与画质受限 |
| 无音频设备 | 只能用 `--audio none` 或 null sink |
| 排队与配额 | 开播时间不可控 |
| GitHub 使用条款 | 与项目构建/测试无关的持续负载有账号风险 |

结论：**验证继续用托管 runner；生产用一台常开机器**（Windows 抓窗口最省事，Linux 次选，macOS 第三）。
若确实希望用 Actions 编排，可注册 **self-hosted runner**（没有 6 小时限制、可用本机 GPU），
但必须限制为仅 `workflow_dispatch` 触发——公开仓库的 self-hosted runner 若允许 fork PR 触发，
等于让外部代码在自家机器上执行。

## 11. 三平台音视频采集配置（含游戏声音）

三平台都要支持，且都要有游戏声音。画面与音频的来源在不同平台上并不相同，下表是已实现的参数组合。

先列出设备（每个平台都用同一个命令）：

```bash
node streaming/broadcast/src/cli.js --list-audio
```

- Windows：`ffmpeg -list_devices true -f dshow -i dummy`（只看 `(audio)` 项）
- macOS：`ffmpeg -f avfoundation -list_devices true -i ""`（画面与音频索引在同一张表里）
- Linux：`pactl list short sources`（系统输出的 **monitor** 源通常以 `.monitor` 结尾）

### Windows

游戏声音必须先"变成可录制的输入设备"，二选一：

1. **启用"立体声混音"（Stereo Mix）**：声音面板 → 录制 → 右键显示已禁用设备 → 启用
2. **安装虚拟声卡**（推荐，音质与稳定性更好）：VB-Audio Cable → 把游戏/系统输出设为 `CABLE Input`，录制 `CABLE Output`

```powershell
# 抓 Minecraft 窗口 + 虚拟声卡
node streaming/broadcast/src/cli.js --supervise `
  --capture window --title "Minecraft*" `
  --audio device --audio-device "CABLE Output (VB-Audio Virtual Cable)" `
  --fps 30 --bitrate 6000k --out broadcast.jsonl
```

要点：

- `--audio desktop` 在 Windows **不可用**（ffmpeg 的 dshow 没有 loopback），必须给具体设备名，CLI 会明确报错提示
- 设备采样率设为 48 kHz，关闭"音频增强"，否则会有杂音或音画不同步
- 不要同时外放并把麦克风当输入（会产生回声/啸叫）

### Linux（PulseAudio / PipeWire）

```bash
# 列出 monitor 源
pactl list short sources | grep monitor

# 方式一：自动使用 default sink 的 monitor
node streaming/broadcast/src/cli.js --supervise --capture desktop --audio desktop --fps 30 --bitrate 6000k --out broadcast.jsonl

# 方式二：指定 sink（名字来自 pactl list short sinks）
node streaming/broadcast/src/cli.js --supervise --capture desktop \
  --audio desktop --audio-sink alsa_output.pci-0000_00_1f.3.analog-stereo \
  --fps 30 --bitrate 6000k --out broadcast.jsonl

# 方式三：直接给一个 monitor 源名；ALSA 设备可用 --audio-format alsa
node streaming/broadcast/src/cli.js --supervise --capture desktop \
  --audio device --audio-device alsa_output.pci-0000_00_1f.3.analog-stereo.monitor \
  --fps 30 --bitrate 6000k --out broadcast.jsonl
```

要点：

- 无桌面环境（服务器 + Xvfb）时，音频来自 PulseAudio 的虚拟 sink；若完全没有音频子系统，用 `--audio none` 或先建一个 null sink：
  `pactl load-module module-null-sink sink_name=orzmc`
- 用 `--capture desktop` 时画面是整屏；窗口遮挡无法避免，直播机应专用

### macOS

macOS 能用**一个 avfoundation 输入**同时取画面与音频（CLI 已自动合并，避免两路时钟漂移）：

```bash
node streaming/broadcast/src/cli.js --list-audio          # 确认画面与音频索引
node streaming/broadcast/src/cli.js --supervise --capture desktop \
  --audio avfoundation --audio-device 1 \
  --fps 30 --bitrate 6000k --out broadcast.jsonl
# -i 1:1 表示屏幕索引 1 + 音频索引 1
```

- 需要系统声音时，安装 **BlackHole**（或 Soundflower）并把系统输出路由到它，再在 `--list-audio` 里找到它的索引
- 若用两个独立输入（画面 `1:none` + 音频 `none:<index>`），CLI 会显式 `-map 0:v:0 -map 1:a:0`

### 音画同步与编码

- 音频统一 48 kHz、AAC 128 kbps、双声道；有音频时 CLI 会自动加 `-map 0:v:0 -map 1:a:0`
- 关键帧间隔 2 秒（`-g 2×fps`），符合 YouTube 要求
- 音画不同步时优先检查：设备采样率不一致、CPU 过载（看采样里的 `low-fps`/`drop_frames`）、虚拟声卡的缓冲设置

### 平台能力小结

| 平台 | 画面 | 系统声音 | 备注 |
|---|---|---|---|
| Windows | `gdigrab`（窗口/整屏） | `--audio device --audio-device "<dshow 名>"` | `--audio desktop` 不支持 |
| Linux | `x11grab`（整屏） | `--audio desktop`（pulse monitor）或指定源 | 需要音频子系统或 null sink |
| macOS | `avfoundation`（整屏） | `--audio avfoundation --audio-device <索引>`（同源）或 `--audio device` | 系统声音需 BlackHole 等 |

## 12. 用 YouTube Live API 自动建流（路径 B）

> 凭证归属：本项目**不发布公共 OAuth 应用**，每个部署方自建 Google Cloud 项目并授权自己的频道（BYO）。
> 依据与边界见 [ADR-0009](../decisions/0009-credentials-and-host-boundaries.md)：Testing 状态 refresh token 7 天过期、
> sensitive scope 的公共应用需要验证、配额是**项目级**共享。

**为什么需要**：stream key 可以长期复用，但 **broadcast（直播事件）结束后不能重开**。只靠固定 key
推流时，第二次之后往往"数据被接收但没有新视频"。用 Live API 可以让每次开播都自动创建并绑定新的
broadcast，并在结束时收尾。

### 一次性准备（约 10 分钟）

1. Google Cloud Console → 新建项目 → 启用 **YouTube Data API v3**
2. OAuth 同意屏幕：类型 External，填应用名；**发布状态保持 Testing**，把你的频道账号加为测试用户
   （Testing 状态签发的 refresh token 有效期 7 天，长期使用需转为 In production）
3. 凭据 → 创建凭据 → **OAuth 客户端 ID → 桌面应用**，得到 client id / client secret
4. 在本机生成 refresh token：

```bash
cd streaming/broadcast
YOUTUBE_CLIENT_ID=... YOUTUBE_CLIENT_SECRET=... node scripts/authorize-youtube.mjs
# 无浏览器的主机可加 --manual：脚本打印授权 URL，你粘贴 code
# 只做健康检查、不需要建流时加 --readonly
```

脚本会打印 refresh token，**只把它存进密钥管理**（不要提交、不要贴到聊天）：

```bash
gh secret set YOUTUBE_CLIENT_ID --repo OrzMC/OrzMCLive
gh secret set YOUTUBE_CLIENT_SECRET --repo OrzMC/OrzMCLive
gh secret set YOUTUBE_REFRESH_TOKEN --repo OrzMC/OrzMCLive
```

### 使用

```bash
export YOUTUBE_CLIENT_ID="..."
export YOUTUBE_CLIENT_SECRET="..."
export YOUTUBE_REFRESH_TOKEN="..."

node src/cli.js --live-api --supervise \
  --capture window --title "Minecraft*" \
  --audio device --audio-device "CABLE Output (VB-Audio Virtual Cable)" \
  --fps 30 --bitrate 6000k \
  --privacy unlisted --live-resolution 1080p --live-frame-rate 30fps \
  --max-runtime 3600 --out broadcast.jsonl
```

每次运行会：

1. `liveStreams.insert` 创建可复用流（返回 ingestion 地址与 **stream key，只在内存中使用**）
2. `liveBroadcasts.insert` 创建直播事件，`enableAutoStart`/`enableAutoStop` 开启，默认 **unlisted**
3. `liveBroadcasts.bind` 绑定流到事件
4. 用返回的 ingest URL 推流（`--supervise` 时崩溃会重连，但**复用同一个 broadcast**）
5. 结束时 `transition=complete`，再读取 `liveStreams.status.healthStatus` 作为平台层证据
6. `--delete-after` 时删除流与事件，避免 Studio 里堆积测试直播

关键参数：`--privacy`（默认 unlisted）、`--live-resolution`、`--live-frame-rate`、`--live-title`、`--delete-after`。

### 日志与证据

JSONL 里新增 `type=live-event` 行：

```json
{"type":"live-event","event":"stream-created","ingest":"rtmps://a.rtmps.youtube.com/<redacted>","resolution":"1080p","frameRate":"30fps"}
{"type":"live-event","event":"broadcast-created","privacyStatus":"unlisted"}
{"type":"live-event","event":"bound"}
{"type":"live-event","event":"push-finished","reason":"ended","code":0}
{"type":"live-event","event":"broadcast-completed"}
{"type":"live-event","event":"health","health":"good"}
```

`ingest` 永远脱敏；`broadcastId`/`streamId` 不是秘密，可用于在 Studio/API 中定位资源。

### 配额

YouTube Data API 每天 10,000 单位（默认配额）：

| 调用 | 约消耗 |
|---|---|
| `liveStreams.insert` | 50 |
| `liveBroadcasts.insert` | 50 |
| `liveBroadcasts.bind` | 50 |
| `liveBroadcasts.transition` | 50 |
| `liveStreams.list`（健康） | 1 |

每次开播约 200 单位，即每天约 50 次开播；长稳测试（一天 1–2 次）完全够用。

### 故障对照

| 现象 | 原因 | 处理 |
|---|---|---|
| `OAuth refresh failed (400): invalid_grant` | refresh token 过期（Testing 状态 7 天）或被撤销 | 重新跑授权脚本，更新 secret；或把 OAuth 应用转为 In production |
| `liveStreams.insert failed (403): quotaExceeded` | 当日配额用尽 | 次日重试，或申请配额提升 |
| `liveBroadcasts.insert failed (403): …not enabled` | 频道未开启直播功能 | 在 Studio 完成直播功能开通 |
| `health=bad` 或 `configurationIssues` 非空 | 编码参数与 broadcast 设置不符（分辨率/帧率/码率/关键帧） | 对齐 `--live-resolution`/`--live-frame-rate` 与编码参数 |
| 推流正常但 `health=noData` | 平台尚未收到足够数据或事件未开播 | 看 `listBroadcasts` 的状态；确认 bind 成功 |

### 12.0 首次真实 Live API 冒烟：PASS（2026-12-11）

[Run #48772246518](https://github.com/OrzMC/OrzMCLive/actions/runs/48772246518)

```
stream-created     streamId=mUpPpgQ…9853957  ingest=rtmps://a.rtmps.youtube.com/<redacted>  720p 30fps
broadcast-created  broadcastId=7hQTB0aRFw8   unlisted
bound
push-finished      reason=ended code=0        (30 秒推流)
broadcast-completed
health             good  configurationIssues=[]  streamStatus=active
broadcast-deleted / stream-deleted
```

采样：61 个（59 ok / 1 degraded 启动瞬态）。

结论：**建流 → 绑定 → 自动开播 → 推流 30 秒 → 结束 → 读取平台健康 → 删除测试资源** 全链路可用，
且 YouTube 侧 `healthStatus=good`、无配置问题。这是 ADR-0005「平台层健康」的第一个真实证据。

说明：`delete=1` 会在结束后删除 stream 与 broadcast，因此 Studio 里**不会留下**这次测试直播；
需要保留记录时把 `.smoke-args` 的 `delete` 设为 0。

### 12.1 网络受限（浏览器能开、脚本连不上 Google）

症状：授权页能打开，但终端报 `Token exchange could not reach Google: fetch failed`，或 `--live-api` 报 `fetch failed`。

原因：**Node 的 `fetch` 默认不读取系统/浏览器代理**（浏览器走代理不代表 Node 走代理）。

三种可行做法（任选其一）：

**A. 让 Node 的 fetch 走代理（Node 24+，最省事）**

```bash
# 实测可用：设置后 fetch 会使用 HTTPS_PROXY
NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:7890 \
  YOUTUBE_CLIENT_ID=... YOUTUBE_CLIENT_SECRET=... \
  node scripts/authorize-youtube.mjs
```

**B. 授权脚本内建 curl 代理（不依赖 Node 版本）**

```bash
# 1) 打印授权 URL（固定 redirect: http://127.0.0.1:8765）
YOUTUBE_CLIENT_ID=... YOUTUBE_CLIENT_SECRET=... \
  node scripts/authorize-youtube.mjs --manual
# 2) 浏览器打开 URL 并授权；页面打不开是正常的，从地址栏复制 code
# 3) 用 curl 走代理交换 token
YOUTUBE_CLIENT_ID=... YOUTUBE_CLIENT_SECRET=... \
  node scripts/authorize-youtube.mjs --code "<粘贴 code>" --proxy http://127.0.0.1:7890
```

脚本检测到 `--proxy` 或 `HTTPS_PROXY` 时会改用 `curl`（curl 会读代理设置）。

**C. OAuth Playground（不需要本地脚本，但需要 Web 类型 client）**

1. Google Cloud 另建一个 **Web application** 类型的 OAuth client，把
   `https://developers.google.com/oauthplayground` 加入 Authorized redirect URIs
2. 打开 <https://developers.google.com/oauthplayground/>
3. 右上齿轮 → 勾选 *Use your own OAuth credentials* → 填入上述 Web client 的 id/secret
4. 左侧 scope 填 `https://www.googleapis.com/auth/youtube` → Authorize APIs → 登录授权
5. 点 *Exchange authorization code for tokens* → 复制 `refresh_token`
6. 之后 CI/直播机用**这个 Web client** 的 id/secret + 该 refresh token

**前提**：授权那一步必须由一台**能访问 Google 的浏览器**完成（手机热点 / 代理 / 其他网络）。
Google 不允许程序代替用户点击授权，因此这一小步无法自动化。

### 12.2 先验证凭证（不建流、不推流）

```bash
NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:7890 \
  YOUTUBE_CLIENT_ID=... YOUTUBE_CLIENT_SECRET=... YOUTUBE_REFRESH_TOKEN=... \
  node scripts/check-youtube-auth.mjs
```

成功输出 `OAuth OK. Visible broadcasts: N` 并列出最近直播；失败时会区分：

| 输出 | 含义 | 处理 |
|---|---|---|
| `fetch failed` + 网络提示 | 网络/代理问题（不是凭证） | 按 §12.1 配置代理 |
| `invalid_grant` | refresh token 过期/被撤销 | 重新授权；Testing 状态 7 天过期 |
| `403 … not enabled` | 频道未开通直播 | 在 Studio 开通直播功能 |

### 12.3 WSL 里代理不通（`curl: (7) Failed to connect ... via 127.0.0.1`）

症状：走方法 A/B 时 `curl exited with code 7`，代理写的是 `127.0.0.1:7890`。

原因：**WSL2 里的 `127.0.0.1` 是 Linux 虚拟机自己**，不是 Windows 主机；而且 Windows 上的
代理软件默认只监听 `127.0.0.1`，WSL 访问不到。

三种解法（任选其一）：

**A. 代理软件开启 Allow LAN，WSL 用主机地址（最快）**

1. 在 Clash/V2Ray 等代理软件里打开 "Allow LAN"（监听 `0.0.0.0:7890`）
2. 在 WSL 里取主机地址：

```bash
ip route show default | awk '{print $3}'     # 通常 172.x.x.1
```

3. 用它作为代理重跑：

```bash
HTTPS_PROXY=http://172.x.x.1:7890 \
YOUTUBE_CLIENT_ID=... YOUTUBE_CLIENT_SECRET=... \
node scripts/authorize-youtube.mjs --manual
# 浏览器授权后复制 code
HTTPS_PROXY=http://172.x.x.1:7890 \
YOUTUBE_CLIENT_ID=... YOUTUBE_CLIENT_SECRET=... \
node scripts/authorize-youtube.mjs --code "<code>"
```

**B. WSL 启用 mirrored 网络（Windows 11，改一次永久生效）**

在 `%UserProfile%\.wslconfig` 中加入：

```ini
[wsl2]
networkingMode=mirrored
```

然后 `wsl --shutdown` 重启 WSL。之后 WSL 里的 `127.0.0.1:7890` 就是 Windows 的代理。

**C. 在 Windows 侧运行脚本**

如果 Windows 上装了 Node，直接在 PowerShell 里跑（`127.0.0.1:7890` 即主机代理）：

```powershell
cd E:\dev\OrzMCLive\streaming\broadcast
$env:HTTPS_PROXY="http://127.0.0.1:7890"
$env:YOUTUBE_CLIENT_ID="..."; $env:YOUTUBE_CLIENT_SECRET="..."
node scripts\authorize-youtube.mjs --manual
```

注意：**loopback 回调方向不同**。Windows 浏览器 → WSL 的 `127.0.0.1:<port>` 通常可用（WSL2 的
localhostForwarding），而 WSL 脚本 → Windows 代理需要上面的主机地址；用 `--manual` 可以完全避开回调问题。

### 12.4 凭证泄漏后的处置

如果 `client secret` 或 `refresh token` 出现在截图、聊天、日志或工单里：

1. Google Cloud → 凭据 → 该 OAuth client → **重置密钥**（旧 secret 立即失效）
2. 重新跑授权脚本拿新的 refresh token（重置 secret 会使旧 refresh token 失效）
3. 更新仓库 secret：`gh secret set YOUTUBE_CLIENT_SECRET` / `gh secret set YOUTUBE_REFRESH_TOKEN`
4. 检查 GitHub Actions 日志与 artifact 中没有出现新值（本项目所有日志都做了脱敏）

### 12.5 OAuth Playground：在浏览器里完成全部交换（推荐用于网络受限环境）

当本地 `curl`/Node 都拿不到代理时，Playground 在**浏览器里**完成授权与 token 交换，
复用浏览器已有的代理，不需要任何本地网络配置。

1. Google Cloud → 凭据 → **创建凭据 → OAuth 客户端 ID → Web 应用**
2. "已获授权的重定向 URI" 添加：`https://developers.google.com/oauthplayground`
3. 记下该 **Web client** 的 client id / secret（之后 CI 用这一对，不是桌面应用那个）
4. 打开 <https://developers.google.com/oauthplayground/>，点右上角 ⚙
5. 勾选 *Use your own OAuth credentials*，填入 Web client 的 id/secret，关闭设置
6. 左侧 "Input your own scopes" 填 `https://www.googleapis.com/auth/youtube`，点 **Authorize APIs**
7. 选择账号 → 授权（未验证应用会提示，点"高级 → 继续"）
8. 回到 Playground，点 **Exchange authorization code for tokens**
9. 在响应里复制 `refresh_token`

注意：

- 只有**首次**授权才返回 `refresh_token`。若响应里没有，去
  <https://myaccount.google.com/permissions> 撤销该 client 的授权后重来
- `refresh_token` 与 client 绑定：Playground（Web client）签发的 token 必须配 Web client 的 id/secret 使用
- 桌面应用（Desktop）类型的 client **不能**用于 Playground（redirect URI 不在白名单）

### 12.6 代理端口自查

授权脚本现在会在 curl 失败时**自动探测本机常见代理端口**（7890/7897/7891/10808/10809/1080/8888/8080/8118），
并直接提示应该用哪个端口。典型输出：

```
A local proxy IS listening on 127.0.0.1:7897.
HTTPS_PROXY probably points at the wrong port. Retry with:
  HTTPS_PROXY=http://127.0.0.1:7897 node scripts/authorize-youtube.mjs ...
```

`check-youtube-auth.mjs` 在检测到 `HTTPS_PROXY` 时会改用 `curl` 发起请求（Node 的 fetch 不读代理），
因此自检也只需要设置环境变量即可。

## 13. 推流卡住但进程不退出（ffmpeg 的 httpproxy 对 RTMPS 不可靠）

症状：`stream-created` / `bound` 都成功，但采样里 `frames`、`outTimeMs`、`totalSizeBytes`
**完全冻结**，`fps` 逐渐下降，最终连续 `degraded`（`output-clock-stalled` + `no-frames-captured`）触发重启。

**根因（实测确认）**：当环境里存在 `HTTPS_PROXY` 时，ffmpeg 会用 `httpproxy` 协议推 RTMPS。
该路径在约 8.6 KB 后断开，ffmpeg 日志为：

```
[httpproxy] Stream ends prematurely at 8666
[tls] Error in the pull function / The specified session has been invalidated
```

这看起来像"网络被墙"，实际是 ffmpeg 的代理实现对 RTMPS 不可用：清除代理变量、让流量走系统路由（TUN）后，
**同一台机器、同一网络、同一 stream key** 可以正常推流（`frame=300 fps=31 speed=1.04x`，退出码 0）。

**代码已处理**：推流子进程默认清除 `HTTPS_PROXY` / `HTTP_PROXY` / `ALL_PROXY`（含小写形式），
而 Live API 调用仍然使用代理。若目标机器没有 TUN、只能显式代理，设置 `ORZMC_FFMPEG_KEEP_PROXY=1` 保留原行为。

**排查顺序**：

1. `--live-api` 的 TCP 预检是否通过（`preflight-ok`）；
2. 采样里 `frames` / `outTimeMs` 是否递增；冻结时用 `-loglevel info` 运行 ffmpeg，看是否出现 `httpproxy`；
3. 确认 `ORZMC_FFMPEG_KEEP_PROXY` 没有被意外设置。

## 14. 经代理/TUN 的网络：用 RTMP 1935 + 音轨（本机实测）

2026-12-12 在国内网络 + Clash Verge（TUN + mixed-port 7897，出口 64.176.82.52）的 Windows 11 上
排查出一条可用的本机路径。**两个条件缺一不可**：

| 条件 | 错误做法 | 正确做法 | 证据 |
|---|---|---|---|
| ingest 协议 | RTMPS 443（`a.rtmps.youtube.com`） | **RTMP 1935**（`a.rtmp.youtube.com`） | RTMPS：broadcast 停在 `ready`、`transition` 返回 `403 Invalid transition`、`health=noData`；RTMP：`live` → `complete ok` → `health=good` |
| 音轨 | `-an`（纯视频） | **静音 AAC 音轨**（`anullsrc`） | 纯视频：同一条件仍 `noData`；补静音轨后 `health=good` |

最终本机完整链路（Minecraft 客户端 → 窗口采集 → 静音音轨 → RTMP 1935）：

```
preflight-ok (a.rtmp.youtube.com:1935)
stream-created → broadcast-created → bound
push-finished → broadcast-completed → health: good
broadcast-stop(exited) → finished       采样 211 / ok 210
```

用法：

```powershell
# host.env.ps1
$env:BROADCAST_ARGS = '--live-api --supervise --capture window --title "Minecraft*" `
  --fps 30 --bitrate 6000k --privacy unlisted --ingest-proto rtmp'
```

注意：

- `--ingest-proto` 默认仍是 `rtmps`；只有在 RTMPS 路径不可用（代理/TUN/受限网络）时才改 `rtmp`。
- RTMP 是明文传输，stream key 会经过本地网络与代理节点；仅在受控网络上使用。
- 无采集设备的主机（服务器、CI）现在自动补静音音轨，不需要额外参数。
- 判断成功永远看平台侧 `healthStatus`，不是本地 ffmpeg 的码率或字节数。

### 14.1 两种模式都已实测通过

| 模式 | 触发方式 | 实测结果 |
|---|---|---|
| Live API | `--live-api`：建 stream → 建 broadcast → bind → 自动开播 → complete → health → 清理 | `broadcast-completed` + `health=good` |
| 固定直播码 | 环境变量 `BROADCAST_INGEST_URL=rtmp://a.rtmp.youtube.com/live2/<key>`，CLI 只推流，不建/不绑定/不 complete | 推 44 秒、`health=good`、平台侧 `live` |

固定直播码模式的关键差异：直播对象由 YouTube 频道里已有的那个负责，CLI 不参与生命周期，
因此不会产生 `ready` 残留，也不需要 OAuth（只要 key）。代价是不会自动 `complete`，
需要在推流进程结束前由平台自动停止（Studio 里开启自动停止）或手工结束。

无论哪种模式，两个前提不变：**RTMP 1935** 和 **必须有音轨**。
