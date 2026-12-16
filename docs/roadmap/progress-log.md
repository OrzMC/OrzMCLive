# 进度与证据归档

本文件保存已完成的里程碑细节与证据索引，避免路线图主文档被历史记录撑大。
路线图与后续里程碑见 [README.md](README.md)；当前状态以该文档为准。

---

## P0 — 摄像机核心能力验证（已完成，2026-12-08 收尾）

**技术路线：** 用户于 2026-12-08 批准 P0 技术路线。**生产部署未批准。**

### 验证结论

- A 原版 `/spectate` 第一人称同步与 Shift 退出：PASS（Run #26）。
- B CameraOperator 2.1.1 固定机位、滑轨与正常 clear：PASS（裸用 Run #10/#13；经适配层 Run #47959271082）。
- C 受限程序化控制：PASS（自有 Paper 适配层 + 白名单命令面，无 RCON，见 ADR-0003）。
- 恢复适配层隔离回归：全绿 [Run #47999717586](https://github.com/OrzMC/OrzMCLive/actions/runs/47999717586)（11/11 job，Paper 26.2 build 135 / Java 25）。

### 验收对照

| 退出条件 | 状态 |
|---|---|
| A 原版 `/spectate` 第一人称 | PASS（Run #26） |
| B 预设机位与滑轨满足首版 | PASS |
| C 受限程序化控制（白名单命令、无 RCON） | PASS |
| 异常恢复 | PASS |
| 重连恢复 | PASS（等价路径：跨进程账本 + 冷启动重连） |
| 重启恢复 | PASS（等价路径：跨进程账本；进程内重启受框架限制） |
| 幂等恢复 | PASS（T3 两轮 + T7 不重复恢复断言） |
| 状态保真（物品栏/位置/模式/可见性） | PASS（插件 VERIFY + 服务端自证） |
| 死亡重生 / 跨维度 | PASS（选项 B：只恢复控制状态；T7 / T8） |
| 隐私退出与排除名单 | PASS（ADR-0004，T10，含跨进程持久化） |
| 最小权限（无 OP 操作者） | PASS（T9） |
| 用户批准技术路线 | 已批准（2026-12-08） |
| 生产部署 | **未批准（禁止）** |

### 证据矩阵（隔离 Paper 26.2 build 135 / Java 25）

| 能力 | 场景 / 测试 |
|---|---|
| 账本往返与操作者查找 | `CameraSessionStoreTest`（10/10 离线） |
| 操作者断线恢复 + 服务端自证状态 | `camera-recovery-operator-disconnect` |
| 正常/重复 clear、二次会话幂等 | `camera-recovery-operator-clear` |
| 目标离线持久化 + 拒绝并发会话 | `camera-recovery-target-offline` |
| 适配层会话内预设机位/滑轨播放 + 恢复 | `camera-recovery-preset-playback` |
| 目标死亡重生恢复（选项 B） | `camera-recovery-target-respawn` |
| 跨维度（下界）恢复 | `camera-recovery-cross-dimension` |
| 非 OP 操作者最小权限 | `camera-recovery-least-privilege` |
| 跨服务器进程重启的重连恢复 | `camera-recovery-restart-seed` + `-recover` |
| 隐私退出/排除名单 | `camera-recovery-privacy-optout`（[Run #47998634033](https://github.com/OrzMC/OrzMCLive/actions/runs/47998634033)） |

### 实现位置与交付状态

- 独立插件：`plugin/camera-bridge`（`OrzMCCameraRecovery`），说明见 `plugin/camera-bridge/README.md`。
- 持久化快照 + 会话账本；操作者退出恢复在线目标，目标重连恢复待处理会话。
- 隐私退出：`config.yml` 管理员名单 + `/camera-recovery optout|optin`，状态存 `optout.yml`。
- 测试辅助：`plugin/permission-fixture`（仅测试用，禁止部署）。
- PR #4 保持 Draft，未合并；后续 P1 工作继续叠在该分支上。

### 已知不支持 / 偏差

- 多摄像机：CameraOperator 2.1.1 只有一组全局 operator/camera pair，P0 明确不支持。
- 纯客户端重连与进程内真实重启：pinned fukurou 无对应动作，已用跨进程账本等价路径覆盖（`docs/architecture/isolated-test-harness.md` §8）。
- 原版 `/spectate` 是否遵守同一排除名单：未纳入 P0 范围。
- 排除状态与控制平面（P2/P3）同步：未实现。

---

## P1 — 直播链路验证（进行中）

### L1 + L2（已完成，2026-12-08）

- `streaming/probe`：只读 obs-websocket 5.x 探测，输出分层 JSONL 与 `ok | not-streaming | degraded` 判定。
- `streaming/lab`：mock obs-websocket 端到端，可识别 `bytes-stalled` / "假在推"。
- `streaming/viewer`：ffprobe/ffmpeg 观众端探针骨架，URL 脱敏，判定 `unreachable | no-video | stalled | ok`。
- CI：`Streaming Probe CI` 离线运行全部测试。

### L3（真实推流，已完成主体）

**runner 侧冒烟**

- 测试图案 60.27s / 118 ok（Run #48746316409）。
- Linux 屏幕捕获 60.0s / 30.13 fps / 112 ok（Run #48749522082）。
- 画面 + 合成音轨 45.0s / 83 采样 / 0 丢帧（Run #48751273174）。

**Live API 全链路（Run #48772246518）**

`stream-created → broadcast-created → bound → push 30s → broadcast-completed → health=good → cleanup`
（`healthStatus=good`、`configurationIssues=[]`）。

**直播机真机（Windows 11，2026-12-12）**

- Minecraft 窗口采集 + Stereo Mix 系统声音 + 1920x1080；Live API 与固定直播码两种模式均通过（附录 B）。
- 故障注入：杀 ffmpeg → supervisor 退避重启；杀客户端 → 宿主重启客户端并重建直播；定时停止 → 优雅收尾；三次均恢复至平台 `good`。
- 1080p30 / 6000 kbps 定为该机规格；1080p60 受 gdigrab 抓取上限（~51 fps）限制，见附录 B9。
- 真实游戏声音通过 Stereo Mix 验证（附录 B5）。

**L3 之后修掉的已知问题（2026-12-14，需复测确认）**

- 窗口标题精确匹配 + 进服后标题变化 → 重探测。
- `HOST_OUT` 未传给广播 → 采样缺失；固定码模式无 stop-file 监听。
- 抓屏帧率上限与 ddagrab 遮挡问题 → 规格定为 1080p30。
- warmup 期误判 degraded / `output-clock-stalled` 重复块误报 → 去抖与 warmup 窗口（commit `c852410`）。

**2026-12-15 M2 真机复测（通过）**

- `run.mjs` 冷启动 → 等待进服标题 → 1080p30 窗口采集 + Stereo Mix + Live API：300/300 ok、0 重启、推流中 `health=good`×5、无凭证泄漏。
- 本轮修掉：主菜单→进服标题切换导致 `capture-ready` 误报（新增游戏态标题等待 + `capture-error` 交回宿主）、停止后查健康竞态（推流中 `--health-interval` 轮询 + 报告展示 `healthStates`）、`check-host` 丢弃 stderr 导致音频误报。
- 证据：`game-test/out/m2/host-2026-12-15-run3.jsonl`（gitignore，不入库）；摘要见验收清单附录 B10。

**2026-12-15 故障注入复验（通过）**

- 杀 ffmpeg：1s 退避重启、同一 broadcast 恢复 `health=good`；杀客户端：重启客户端进服后新 broadcast `GNSlBDwFWY8` 恢复 `health=good`；定时停止：两个 broadcast 均完成，退出码 0。
- 汇总：415 采样 / 100% ok / 1 次推流重启；默认直播标题改为宿主本地时区时间（原先 UTC 偏移）。
- 证据：`game-test/out/m2/fault-2026-12-15b.jsonl`（gitignore）。

**仍待完成（见路线图 M2）**

- 播放器端手动 1080p 人眼验收。
- Linux / macOS 真机按清单执行（当前仅有 CI 与文档覆盖，可推迟到确定实际直播机平台时再做）。

### 无人值守支撑件

- `streaming/host/src/l4-state.js`（9 个离线测试）：跨运行状态文件、未闭合片段补写、可用性按计划窗口计算、重启预算。**尚未接入 `run.mjs`（ADR-0010 待批准）。**
- `login.js` + `client-log.js` + `login-gate.js`（共 17 个离线测试）：AuthMe 提示识别（含真实日志提示）、日志尾读与轮转、注入 `/login`、重试/超时/缺密码阻止开播、密码不入事件。
- **2026-12-15：ADR-0011 批准（A + D 回退），登录门禁已接入 `run.mjs`**：进服→读日志→命中提示自动注入或等待人工→`login-ok` 后才启动推流；未配置密码遇提示直接阻止开播；客户/推流子进程不继承 `ORZMC_LOGIN_PASSWORD`。`scripts/send-login.ps1` 只从环境变量取密码，用 `SendInput` 输入。待直播机配置 `ORZMC_LOGIN_PASSWORD` 后做正向实测（agent 会话可能拦截键盘注入）。
- 上游依赖：自动进服 `orzmc client -s` 已落地（OrzMC/OrzMC#337，2.19.0+）。
- 编码规格：首版定为 1080p30 / 6000 kbps（YouTube 官方 1080p30 范围 3000–6000 kbps）；Live API 模式对码率越界输出 `settings-warning`。

### L2/L3 相关文档

- 直播机验收清单（含附录 A/B/C）：`docs/operations/host-acceptance-checklist.md`
- 无人值守运行手册：`docs/operations/unattended-broadcast-runbook.md`
- 宿主编排：`streaming/host/README.md`
- 健康分层与门槛：ADR-0005；采集路线：ADR-0006；凭证边界：ADR-0009

### 已推迟 / 已冻结

| 事项 | 状态 |
|---|---|
| Bilibili 平台 | **冻结**（账号粉丝量未达标，拿不到推流码；平台层健康信号无法实测） |
| 凭证轮换 | 用户决定推迟，生产前统一处理（见验收清单附录 C） |
| Linux / macOS 真机验收 | 待实际直播机平台确定 |
| 1080p60 | 需推翻 ADR-0006 改用 OBS 或更换捕获硬件，待决策 |

---

## 相关 ADR 状态快照

| ADR | 状态 |
|---|---|
| 0001 摄像机路线优先顺序 | PROPOSED（P0 验证顺序已执行；最终产品路线在 P2/P3 集成时固化） |
| 0002 控制平面契约 | PROPOSED（P2/P3 实现前需确认） |
| 0003 断线恢复适配 | ACCEPTED（生产部署未批准） |
| 0004 隐私退出 | ACCEPTED |
| 0005 直播健康分层与门槛 | ACCEPTED（A1–A4、D1–D7；平台仅 YouTube，Bilibili 冻结） |
| 0006 采集与推流路线 | ACCEPTED（ffmpeg 直采直推替代 OBS） |
| 0007 客户端 mod 调研 | ACCEPTED（不采用） |
| 0008 直播运行载体 | PROPOSED（托管 runner 仅验证，生产用自有机器） |
| 0009 凭证与宿主边界 | ACCEPTED |
| 0010 L4 长稳分片 | PROPOSED（待批准，M4 门禁） |
| 0011 无人值守登录 | PROPOSED（待批准，M3 门禁） |

**2026-12-15 登录门禁接线验证（通过，无需密码的路径）**

- 正向（`ORZMC_REQUIRE_MANUAL_LOGIN=1` + 临时日志触发提示，人工成功行）：事件顺序 `login-required → login-ok → broadcast-started`，确认登录成功后才开播。证据 `game-test/out/m3/positive-manual.jsonl`。
- 负向（无密码遇提示）：`login-required → login-failed(password-missing) → login-blocked-broadcast`，且**没有** `broadcast-started`。证据 `game-test/out/m3/negative-nopassword.jsonl`。
- 同时修掉宿主 `log()` 并发 `appendFile` 丢事件的问题（改为同步追加），否则门禁阻塞事件不会落 JSONL。
- 待办：真实键盘注入正向验证需在 `host.env.ps1` 设置 `ORZMC_LOGIN_PASSWORD`（由用户在直播机本机填写，不入库、不发聊天）；agent 会话可能拦截注入，需真实桌面会话确认。

**2026-12-15 凭证环境变量化**：账号改用 `ORZMC_ACCOUNT`（覆盖/追加客户端 `-u`），密码保持 `ORZMC_LOGIN_PASSWORD`；两者分开管理，换账号/轮密码无需改 `ORZMC_CLIENT_ARGS`。本机 `host.env.ps1` 已切换为账号变量 + 不含 `-u` 的参数。

**2026-12-15 自动登录真机正向与失败路径验证（通过）**

- 用户已在 `host.env.ps1` 填入 `ORZMC_LOGIN_PASSWORD`（此前该行仍被注释，已取消注释生效；值为本机私有、不入库）。
- 正向（强制 `/logout` 触发提示）：`login-required → login-attempt(1) → login-attempt(2) → login-ok → broadcast-started → health=good`；客户端日志出现 `登录成功`；密码未出现在 JSONL/宿主日志/客户端日志。证据 `game-test/out/m3/real-login-forced.jsonl`。
  - 观察：世界加载初期第一次注入被丢弃，4s 后重试成功（门禁重试设计有效）。
  - 该轮尾部 degraded 是采集到证据后测试编排器强制结束所致，不是产品故障；干净长跑证据见 `game-test/out/m2/host-2026-12-15-run3.jsonl`。
- 负向（故意错误密码）：`login-required → login-failed(attempts-exhausted) → login-blocked-broadcast`，**没有启动推流**，宿主退出码 1。证据 `game-test/out/m3/wrong-password.jsonl`。
- 人工回退模式（`ORZMC_REQUIRE_MANUAL_LOGIN=1`）已在接线测试中验证：等待人工登录成功后才开播。
- 结论：M3 的自动登录部分关闭；M3 剩余 `l4-state.js` 接入（阻塞于 ADR-0010 / D-02）。

**2026-12-15 M2 收尾、M3 完成、D-02/D-04 决策**

- 用户确认 M2 播放器端 1080p30 观感正常 → **M2 关闭**。
- 用户确认 D-02：**ADR-0010 方案 C（单次长开播 + 故障被动续跑）+ Live API**；D-04：**独立机器观众端探针（a）**。
- `l4-state.js` 已接入 `run.mjs`（`streaming/host/src/l4-host.js`）：
  - 每个 broadcast 启动为一个 segment；开始时写状态文件，结束时从 JSONL 切片聚合 samples/okSamples/degraded/broadcastId/platformHealth/capture 并写盘。
  - 崩溃/强杀留下的未闭合 segment 在下次启动时关闭为 `unknown`；超过 `plannedHours` 或重启预算耗尽时拒绝启动新 broadcast（预算耗尽退出码 1，窗口到期退出码 0）。
  - 配置：`HOST_L4_STATE`（路径，未设置则不启用）、`HOST_L4_RUN_ID`、`HOST_PLANNED_HOURS`（默认 72）、`HOST_L4_DAILY_LIMIT`（默认 3）。
- `summarize-jsonl.mjs` 增加 `--merge <l4-state.json> [segment.jsonl ...] [--json]`：输出 L4 汇总（segments 表、累计在线、可用性、重启预算、观察故障）+ 每个分段 JSONL 报告。
- 验证：host 测试 47/47；本地回环 lavfi 推流接线验证 `l4-state-created → l4-segment-begin → l4-segment-end(scheduled)` 状态文件与合并报告正常（`game-test/out/m3/l4-wiring.jsonl` / `l4-state.json`）。
- 仍待提供：独立观众端探针机器（D-04 a）与 72h 机器时间窗口，才能启动 M4。

**2026-12-15 10 小时长稳中间验证启动（M4 预演，非 72h 验收）**

- 用户决定：先做 10h 长稳（暂无独立观众端探针机器），观众端由用户用手机人工观察。
- 配置（本机 `host.env.ps1`，gitignore）：`HOST_L4_RUN_ID=l4-10h-2026-12-15`、`HOST_PLANNED_HOURS=10`、`HOST_L4_DAILY_LIMIT=3`、`HOST_MAX_RUNTIME_MS=36000000`、`HOST_L4_STATE=game-test/out/m4/l4-10h-state.json`、`HOST_OUT=game-test/out/m4/l4-10h.jsonl`。
- 启动（本地时间 21:32，UTC 13:32）：`l4-state-created` → 客户端进服 → `login-not-required`（AuthMe session 有效）→ `l4-segment-begin`(1) → `broadcast-created` e1GLdwvVhT8 → 平台 `health=good`；启动检查 121 采样 / 100% ok / 30.7 fps / 6.19 Mbps。
- 运行中广播：`https://www.youtube.com/watch?v=e1GLdwvVhT8`（unlisted）。
- 偏离：时长 10h（非 72h）；无独立观众端探针（人工手机观察记录）；平台健康由 Live API 每 30s 采样。

**2026-12-15 首轮 10h 长稳中断复盘（incident-1）与修复**

- 现象：21:32 启动的 10h 测试在约 21:37 客户端被服务器/网络 `Timed out` 掉线回主菜单；宿主未识别“仍在运行但已离开服务器”，ffmpeg 持续抓取冻结窗口，22:10 抓帧停滞 → `capture-error` → 宿主用主菜单标题新建广播；期间 22:44 服务器再次重启（paper 掉线）客户端曾自动重连，23:03 再次断开后一直停在主菜单。用户看到的现象即“运行约 1 小时断开/无画面”。
- 根因：① 宿主只监控客户端进程是否存活，不检测“离开服务器/回主菜单”；② `waitForInGameTitle` 超时后仍继续启动广播（会把主菜单推流）。
- 修复（2026-12-15）：
  - 客户端监控：进游戏后在日志中监听 `Client disconnected with reason` 等断开行；20 秒内未回到游戏态即结束客户端句柄，由 runner 停推流→重启客户端→自动进服/登录门禁→重建广播；支持 22:44 那类 17 秒内自动重连而不误重启。
  - `startBroadcast`：`-s/--server` 模式下等待游戏态标题超时时直接失败，不再回退推主菜单。
  - L4 预算修正：未创建成功广播（无 broadcastId、0 采样）的失败尝试不占 segment 预算，只记 `broadcast-setup-failed` 故障。
- 启动 r2 时遇到一次 `OAuth refresh failed (400): invalid_grant`（随后只读校验与重试均正常）；r2 因该瞬时失败与预算计数问题作废，证据归档于 `game-test/out/m4/incident-2/`。
- 重新启动 **r3**（本地 23:34，`l4-10h-2026-12-15-r3`，广播 `KUEHM7pSPow`）：启动检查 112/112 ok、`health=good`。
- 说明：Live API 模式下若宿主重建广播，观看链接会变化（新 broadcastId）；如需固定链接可改用固定直播码模式（但失去平台 `healthStatus`）。

**2026-12-16 凌晨 10h r3 中断分析（incident-3，非 Live API 时长上限）**

- r3 分段：
  - segment 1：23:35–00:50（约 75 分钟），8686 采样 / 8676 ok / 平台 good。
  - segment 2：00:51–00:57（约 6 分钟），691 采样 / 676 ok / 平台 good。
  - segment 3：00:58–01:01（约 3 分钟），349 采样 / 349 ok / 平台 good。
- 每次结束的触发源都是 **Minecraft 客户端与游戏服务器断开**，客户端日志分别为：
  - 00:49:41 `Client disconnected with reason: Disconnected`
  - 00:57:07 `Client disconnected with reason: Internal Exception: java.net.SocketException: Connection reset`
  - 01:01:16 `Client disconnected with reason: Disconnected`
  - 宿主监控按设计在 20s 内确认未回到游戏态后重启客户端并重建广播（新 broadcastId），因此手机上的旧链接自然显示结束。
- 不是 YouTube Live API 时长上限：平台健康在断开前一直是 good，广播均由宿主正常 complete；单段最长 75 分钟（YouTube 常见单场上限约 12 小时，10h 计划本身在其内）。
- 01:02 第 4 次客户端进服后因 `segmentBudget` 3/3 耗尽（暂定 `dailyLiveLimit=3`）而按设计拒绝开播并退出。
- 证据归档：`game-test/out/m4/incident-3/`（state + JSONL）；合并报告结论 `budget-exhausted`，可用性 14.1%（2.16h 中在线 1.41h）。
- 待用户决策：游戏服/本地网络是否在 00:49–01:01 波动；10h 中间测试的重启预算是否上调（暂定 3/天 的假设已不准确，当日实际创建远超 3 次）；以及是否改用固定直播码模式保持观看链接不变（代价：无平台 healthStatus）。

**2026-12-16 凌晨 10h r4（固定直播码模式）启动**

- 用户确认 00:49 前后为游戏服与客户端断开（疑运营商强制关闭 TCP），并决定 10h 中间测试改用**固定直播码模式**（Live API 掉线重建会新起广播，无法连续观看）。
- 配置（本机 `host.env.ps1`）：启用 A 模式 `BROADCAST_INGEST_URL`（真实 key 仅本机，不打印/不入库）；`BROADCAST_ARGS='--supervise --capture window --title "Minecraft*" --fps 30 --bitrate 6000k --audio device --audio-device "Stereo Mix (Realtek(R) Audio)"'`；`HOST_L4_RUN_ID=l4-10h-2026-12-16-r4-fixed`；`HOST_L4_DAILY_LIMIT=12`（中间测试预算上调）；`HOST_PLANNED_HOURS=10`、`HOST_MAX_RUNTIME_MS=36000000`。
- 启动（本地 01:57，UTC 17:57）：进服 → `l4-segment-begin(1)` → 采样正常（158 采样 / 100% ok / 30.2 fps / ~6.2 Mbps），无 Live API 事件。
- 固定码对应的频道持久直播：`OrzMC直播`（public，`1IfKxSBbHn4`，https://www.youtube.com/watch?v=1IfKxSBbHn4 ）。
- 偏离记录：固定码模式无平台 `healthStatus`（仅本地采样 + 手机人工观察）；10h 预算 12 为中间测试设定，非 72h 验收口径；固定码模式不会自动结束直播，10h 到期后需要在 YouTube Studio 手动停止。

**2026-12-16 10h 中间长稳 r4（固定直播码）结果**

- 计划 10h（01:57:53–11:57:54 本地），按时 scheduled 停止，宿主退出码 0；`manual-stop-required` 已提示（固定码不自动结束直播）。
- 汇总：**可用性 99.25%（累计在线 9.92h / 10h）**；68,171 采样，ok 68,097（99.89%），degraded 74，not-pushing 0；`summarize --merge` 结论 pass；状态 verdict pass；预算 3/12；无未闭合 segment。
- 分段：seg1 01:58:39–11:43:14（9h45m，crash：客户端 11:42:50 `Disconnected`）→ seg2 11:45:49–11:46:54（65s，crash：11:46:21 `Disconnected`）→ seg3 11:48:03–11:57:54（scheduled）。两次断线均由宿主监控自动重启客户端并恢复固定码推流，**未新建广播**（持久直播 `OrzMC直播`/`1IfKxSBbHn4`，链接保持不变）。
- 内部 ffmpeg 重启 21 次，全部为 `degraded` 触发（output-clock-stalled×57、no-frames-captured×60、slow-output-clock×11、dropping-frames×3），均有恢复、无 `given-up`/`capture-failed`；最长采样间隔 159.9s 出现在 11:45:53（客户端重启空档）。
- 检查结论：作为 10h 中间测试**通过**；暴露两点需在 72h 前处理：① 客户端断线→重新进服耗时约 2–2.5 分钟，超过 72h D5 单次 ≤60s 的门槛（需缩短 RTO 或调整方案）；② 内部 ffmpeg 重启频率约 2 次/小时，需确认观众端是否可感知以及是否调整阈值/采集参数。
- 偏离：固定码无平台 `healthStatus`；无独立观众端探针（手机人工观察）；AuthMe session 全程有效，重连时均为 `login-not-required`（自动登录已另行验证）。
- 证据：`game-test/out/m4/l4-10h.jsonl`、`l4-10h-state.json`、`l4-10h-report.md`。

**2026-12-16 掉线不中断直播：standby 源切换（修复）**

- 现象/根因：此前宿主把广播进程生命周期绑定在客户端会话上。客户端掉线时宿主停推流→重启客户端→再起推流；固定码会留下约 1–2.5 分钟无画面空档，Live API 还会新建广播（新链接），观众端表现为“直播中断”。
- 修复：广播进程改为**整场常驻**，宿主通过控制文件 `orzmc-stream-control-<pid>.json` 切换输入源：
  - 正常：`--capture window --title <游戏标题>`（游戏窗口）；
  - 掉线瞬间（命中 disconnect 日志即切换，不等 20s 确认）：切到 `--capture image --path streaming/broadcast/assets/reconnecting-1080p.png` 的 1080p 重连画面；
  - 客户端重启/重新进服/登录成功后：切回新游戏标题。全程不重启 RTMP/直播会话，不新建 broadcast，RTMP 源切换空档约 1–2 秒。
  - broadcast CLI 新增 `--control-file`、`--capture image`；supervisor 对 `source-changed` 立即重连且不消耗重启预算；L4 segment 生命周期跟随广播进程（客户端重启不再切 segment），disconnect 记入 `observedFaults`（kind `client-disconnect`）。
- 本地 RTMP 回环端到端验证（`game-test/out/m5/`）：流中杀掉 Minecraft 客户端 → 采样 capture 由 `window → image → window`，**广播进程只 spawn 1 次**，最长采样间隔 1679ms，L4 单一 segment（scheduled 结束），通过。
- 说明：该机制同样适用于 Live API 模式（同一进程内 live session 不退出，因此不再新建广播）；需在下一轮真机长跑验证 YouTube 侧表现。

**2026-12-16 直播中调整窗口大小导致画面错乱（修复）**

- 根因：gdigrab 启动时固定窗口缓冲区尺寸；直播中改窗口大小后新帧仍写入旧尺寸缓冲区，导致裁剪/旧画面残留/区域拼合；编码输出分辨率也可能随输入变化。
- 修复：① 推流固定输出画布：宿主自动注入 `--output-size`（`HOST_OUTPUT_SIZE`/`HOST_WINDOW_SIZE`/默认 1920x1080），滤镜 `scale+pad` 恒定 `WxH`；② 新增 `watch-window.ps1` 监听客户区尺寸，变化时通过控制文件递增 generation 仅重启 ffmpeg 采集输入（同一广播/RTMP 会话，约 1–2s 空档），让 gdigrab 以新尺寸重建缓冲。
- 本地回环验证（`game-test/out/m5/`）：1280x720 → 800x600 调整后 `window-size-changed → capture-refresh → source-switch`，恢复健康采样，广播进程 spawn 仍为 1；固定画布滤镜输出恒为 1920x1080。
