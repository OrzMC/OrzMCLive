# P1 直播链路验证计划

更新日期：2026-12-15  
状态：L1 已批准；L2 已实现；L3 主体已在直播机真机通过（YouTube 单平台 + ffmpeg 直推）；L4 待 ADR-0010 批准与机器/时间窗口。
里程碑口径、剩余验收与待决策以[路线图](../roadmap/README.md)为准，证据见[进度归档](../roadmap/progress-log.md)。  
关联：[ADR-0005](../decisions/0005-streaming-health-and-acceptance.md)、[ADR-0006](../decisions/0006-capture-and-push-route.md)、[直播链路可靠性设计](../operations/streaming-reliability.md)

## 1. 目标与非目标

**目标**

1. 证明 OBS 采集链路可控、可观测，并能区分"本地在推流"与"观众端可正常观看"。
2. 证明 Bilibili 与 YouTube 的健康状态被**分别**观测，单平台故障不掩盖另一平台。
3. 证明故障可被检测并有可定位日志，恢复动作可验证。
4. 证明控制平面（Web/Backend）不可用时直播媒体路径不中断。
5. 在约定载体上完成长稳运行并留下可审计证据。

**非目标**

- 不实现观众侧产品功能（播放器、页面）。
- 不引入自建媒体服务器（中继分发为备选，不是首版）。
- 不评估自动摄影、互动控制（P3/P4）。
- 不把推流密钥、Token 写入仓库、日志、截图或 artifact。

## 2. 阶段划分与授权层级

| 阶段 | 内容 | 需要的授权 | 交付证据 |
|---|---|---|---|
| P1-0 | 指标定义、故障注入矩阵、证据格式定稿 | L1 | 本文档 + ADR-0005 |
| P1-1 | OBS 控制通道（obs-websocket 5.x，仅回环）与指标采集；本地/隔离 CI 运行日志 + 指标采样（无凭证） | L2 | **已实现**：`streaming/probe`（只读探测 + 离线协议/判定测试 + CI）。真实 OBS 与回环 ffmpeg 验证为手工步骤（`streaming/README.md` §6） |
| P1-2 | 单平台（YouTube）真实推流 + 平台侧健康采集 | L3 | 平台侧健康数据、断流/恢复记录 |
| P1-3 | 双平台并行推流与独立性验证 | L3 | 双平台对照数据、单平台故障注入记录 |
| P1-4 | 长稳运行（时长与载体按 ADR-0005 决策） | L4 | 全时段采样、故障复盘、可用性结论 |

未获 L2 之前不新增任何 OBS/推流实现代码；未获 L3 之前不向真实平台推流；未获 L4 之前不启动长稳测试。

> 2026-12-15 口径：采集路线已由 ADR-0006 改为 ffmpeg 直采直推（OBS 推迟），平台已由 ADR-0005 D3/D7 收窄为 YouTube 单平台（Bilibili 冻结）。下文中 OBS / 双平台条目保留为设计基线，不阻塞首版退出。

已完成（L1 + L2，2026-12-08）：

- `streaming/probe`：只读 obs-websocket 5.x 探测（`GetVersion`/`GetStats`/`GetStreamStatus`），输出分层 JSONL 与 `ok | not-streaming | degraded` 判定。
- `streaming/lab`：用可编排的 mock obs-websocket 做 CLI 端到端与多采样判定（`bytes-stalled` 可被识别），不接触 OBS 或平台。
- `streaming/viewer`：ffprobe/ffmpeg 观众端探针骨架（元信息 + 窗口帧数），URL 只经 argv 传入且日志脱敏，可判定 `unreachable | no-video | stalled | ok`。
- CI：`Streaming Probe CI` 离线运行全部测试（安装 ffmpeg 后 viewer 集成为真实执行，非 skip）。

L3 完成情况（2026-12-12）：测试图案、Linux 桌面、直播机 Minecraft 窗口 + 真实声音、Live API 与固定直播码、故障注入恢复均已通过；细节见[进度归档](../roadmap/progress-log.md)与[直播机验收清单](../operations/host-acceptance-checklist.md)。

仍需完成（L4 及 L3 收尾）：12-14 修复后复测已完成（2026-12-15，300/300 ok、推流中 `health=good`，见验收清单附录 B10），故障注入复验已于 2026-12-15 通过（杀 ffmpeg / 杀客户端 / 定时停止），M2 余播放器人工确认；随后为无人值守接入（M3，ADR-0011）、长稳机器与时间窗口（M4，ADR-0010）、观众端探针定时接入（D-08）。Bilibili 冻结，不阻塞首版。

## 3. 分层健康指标（定义草案）

| 层 | 指标 | 采集方式 | 判定口径 |
|---|---|---|---|
| 进程层 | OBS 进程存活、版本、启动时长；obs-websocket 可连接 | 进程/端口探测 + `GetVersion` | 不可连接即视为进程层故障 |
| 编码层 | ActiveFps、AverageFrameRenderTime、RenderSkippedFrames、OutputSkippedFrames、CpuUsage、MemoryUsage、AvailableDiskSpace | `GetStats`（建议 5–10s 采样） | 连续 N 次低于阈值/丢帧增长即编码层劣化 |
| 传输层 | 推流进程：out_time 前进、total_size 增速、drop_frames、speed；OBS 路径：outputActive/outputBytes | `ffmpeg -progress pipe:1`（主路径，见 ADR-0006）或 `GetStreamStatus`（OBS 备份路径） | 输出时钟停滞或字节不增长即视为"假在推" |
| 平台层 | YouTube `liveStreams.healthStatus`；Bilibili 待定（见 §6） | 平台 API / 观众端探测 | good/ok/bad/noData；`bad` 或持续 `noData` 即平台层故障 |
| 观众层 | 独立位置拉流的连续性（帧/音画是否前进） | ffprobe 或独立拉流客户端 | 抽样失败次数超过门槛即观众层故障 |

**关键区分**：`outputActive=true` 只说明 OBS 建立了推流连接，不等于观众端正常。P1 的判定必须同时要求传输层与平台层（或观众层）证据。

## 4. 故障注入矩阵

| 场景 | 注入方式 | 期望检测 | 期望恢复 | 不允许出现 |
|---|---|---|---|---|
| 单平台鉴权失败 | 使用错误推流密钥（仅测试用假值） | 该平台传输层/平台层故障 | 另一平台不受影响 | 另一平台被连带停止 |
| OBS 崩溃 | 终止进程 | 进程层故障（连接断开） | 重启后自动恢复推流 | 需要人工改配置才能恢复 |
| 网络中断 | 断网/黑洞路由 | 传输层 outputReconnecting、字节停滞 | 网络恢复后重连 | 长稳期间无人察觉 |
| 上行带宽不足 | 限速到低于双路码率之和 | 编码层丢帧、传输层码率下降 | 降码率或降平台数后恢复 | 数据被当成"平台问题" |
| CPU 打满 | 占满 CPU | 编码层渲染/编码丢帧 | 负载下降后恢复 | OBS 静默降帧但无告警 |
| 控制平面不可用 | 停 Web/Backend | 控制面故障被记录 | 媒体路径不中断 | 直播随控制面一起停 |
| 磁盘不足 | 填充磁盘 | AvailableDiskSpace 低水位 | 清理/停止录制后有记录 | 录制失败但直播显示正常 |

## 5. 长稳执行方案与硬约束

- **GitHub Actions 单 job 上限 6 小时**，因此 72 小时连续运行不能跑在单个 job 里。
- **YouTube 频道有每日直播次数上限**（2026-12-12 实测），每次开播消耗一次。
- 可选载体见 ADR-0005：self-hosted runner、分片 + 状态延续、自有机器手动运行、或降级为 8h/24h。
- **执行形态与分片规则已设计**：[ADR-0010](../decisions/0010-l4-longrun-segmentation.md)（PROPOSED）推荐「单次长开播 + 故障后续跑」，用跨运行状态文件保证片边界不重置计数、停机计入可用性、开播次数有预算上限。
- 若采用分片（L4-b）：每片结束必须写入可延续的状态（累计运行时长、已观察故障、采样游标），并明确"跨片边界不掩盖故障"的判定规则；分片边界本身不得成为"重启重置计数"的漏洞。
- 采样落盘建议：JSONL（每行一个采样点），字段含时间戳、层、指标、值、平台标识；**不含密钥**。保留期与体积上限需在 L4 授权时确定。

## 6. 平台层待决策点

- **YouTube**：`liveStreams.healthStatus` 需要 OAuth 授权，属于外部账号操作；授权范围（只读）与 token 存放方式需要确认。
- **Bilibili**：没有稳定的官方推流健康 API。可选：
  1. 观众端探测（独立网络拉流）；
  2. 平台直播间页面/状态人工核对并记录时间戳；
  3. 社区 API（不稳定，需标注为 best-effort）。
- 若最终无法获得可信的 Bilibili 平台层信号，P1 退出条件必须改写（例如以观众层探测为准），并在 ADR-0005 记录该风险，不能用"OBS 显示正常"替代。

## 7. 证据、审计与安全

- 证据只包含：采样数据、状态判定日志、截图（不含密钥与个人信息）、故障时间线。
- 凭证只经 GitHub Secrets 或本地环境变量注入；不写入 `docs/`、fixtures、提交、日志、截图、artifact。
- 真实账号操作（OAuth、推流密钥）必须显式授权，并评估风控影响（频繁重连可能触发平台限制）。
- 所有脚本与配置默认只监听 `127.0.0.1`，不开放公网控制端口。

## 8. 授权检查表

请按需勾选（可只给 L1/L2）：

- [ ] L1：批准本文档与 ADR-0005 作为 P1 验收基线
- [ ] L2：允许实现 OBS 控制通道与本地指标采集（不推公网），范围限于本仓库
- [ ] L3：允许向真实平台推流，账号为：__________；凭证经 Secrets/本地环境
- [ ] L4：允许长稳运行，载体为：L4-a / L4-b / L4-c / L4-d，时长为：______
- [ ] 允许修改的目录：`docs/`、`streaming/`、`game-test/`、`.github/`（如需增减请注明）
- [ ] 明确禁止：修改 `OrzMCPlugin`、`RealTime`、生产服务器；合并 PR；改仓库设置

## 9. 完成定义（P1）

1. 五层指标在双平台上都有数据，且"假在推"能被识别。
2. 故障注入矩阵全部执行并有检测/恢复证据。
3. 控制平面不可用不影响媒体路径。
4. 长稳达到约定时长与门槛，所有中断可定位。
5. 证据集合不含任何凭证。
6. ADR-0005 的待决策项全部关闭或显式记录风险。

## 附录：为什么不用 OBS 之外的"客户端 mod"路线

2026-12-08 对 Modrinth 与 GitHub 的公开 API 做了定向调研（方法与数据见
[ADR-0007](../decisions/0007-client-side-streaming-mod-survey.md)）：

- Modrinth 上以 `rtmp`、`stream`、`broadcast`、`obs`、`youtube` 等关键词检索，**没有**把 Java 客户端画面编码并推送到 RTMP/YouTube 的 mod；
  命中的项目是录制（ReplayMod）、聊天/互动集成（StreamChatMod、TwitchSpawn）、以及"控制 OBS"（OBSCraft）。
- GitHub 同样的检索也只找到实验性项目，功能为**接收/播放** RTMP 或 HLS，而非推流。

因此 P1 采集路线保持 `Minecraft 客户端 + ffmpeg`。进程隔离（编码器崩溃不影响客户端、可独立重启、
与 MC 版本解耦）在本阶段比"少一个进程"更有价值。
