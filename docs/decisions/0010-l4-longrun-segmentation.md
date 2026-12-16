# ADR-0010：L4 72 小时长稳的执行形态与分片规则

- Status: ACCEPTED（2026-12-15 用户确认：方案 C + Live API；D-04 观众端采用独立机器探针 a）
- Date: 2026-12-12
- Owners: OrzMC
- 关联：[ADR-0005](0005-streaming-health-and-acceptance.md)、[P1 验证计划](../architecture/p1-streaming-validation.md)、[直播机验收清单](../operations/host-acceptance-checklist.md)

## Context

L4 要求在真实链路上连续运行 72 小时，并给出可用性结论。三个硬约束决定了它没法照搬 L3 的做法：

1. **GitHub Actions 单 job 上限 6 小时**，72 小时不能跑在一个 runner job 里。
2. **YouTube 频道有每日直播次数上限**（2026-12-12 实测撞到）。每开一次播就消耗一次，
   72 小时内反复重建直播可能直接耗尽预算。
3. **本项目的 L4 载体是直播机**（受控 Windows/Linux 主机），不是 runner：
   它可以连续运行 72 小时，但可能因电源、网络、游戏崩溃而中断，中断后重启就是**新的一次开播**。

此外，代码里已经具备两件相关能力：`HOST_MAX_RUNTIME_MS`（定时优雅停止）和
`summarize-jsonl`（把 JSONL 采样汇总成报告）。缺的是「跨天/跨次运行如何合并成一份 72h 证据」。

## Options

| 方案 | 做法 | 优点 | 代价 / 风险 |
|---|---|---|---|
| **A. 单次长开播** | 直播机一次开播跑满 72h，不中断 | 不消耗直播次数；证据最干净；无分片边界 | 任何中断都变成一次新开播；72h 内若崩溃多次，次数预算可能耗尽；中断期间没有数据 |
| **B. 主动分片** | 每 6–12h 主动停一次再开，模拟 runner 分片 | 每片都有完整生命周期（complete + health） | 主动分片本身消耗 6–12 次开播，几乎肯定超出每日次数；且把「停机」写进了验收计划 |
| **C. A + 被动续跑** | 以 A 为主；只有真实故障导致中断时才重启，重启后**延续同一份状态**继续跑 | 消耗次数最少；故障恢复本身也被记录成证据 | 需要状态文件与「跨片不重置」的判定规则；片边界时间不均匀 |
| **D. 降级为 8h/24h** | 缩短时长 | 便宜 | 不满足 72h 退出条件（只能作为中间验证） |

## Decision

推荐 **方案 C：以单次长开播为主，中断后被动分片续跑**。

### 状态延续（核心机制）

新增一份跨运行状态文件（默认 `%TEMP%\orzmc-l4-state.json`，路径由 `HOST_L4_STATE` 指定）：

```json
{
  "runId": "l4-2026-12-20",
  "plannedHours": 72,
  "segmentLimitPerDay": 3,
  "startedAt": "2026-12-20T10:00:00Z",
  "segments": [
    { "index": 1, "startedAt": "...", "endedAt": "...", "endReason": "crash|stopped|scheduled",
      "samples": 4321, "okSamples": 4300, "degraded": 21, "platformHealth": "good|ok|bad|noData|null",
      "broadcastId": "...", "manualStopRequired": true }
  ],
  "cumulativeUpMs": 0,
  "observedFaults": [{ "at": "...", "kind": "ffmpeg-exit|client-exit|network", "detail": "..." }],
  "segmentBudget": { "used": 1, "limit": 9 }
}
```

规则：

1. **启动时读状态**：文件存在且 `runId` 相同、未超过 `plannedHours` → 追加一个新 segment，不重置
   `cumulativeUpMs` / `observedFaults` / segment 预算。
2. **每个 segment 结束必须写盘**（正常停止、崩溃、被 kill 都要尽力写；崩溃时靠下一个 segment
   启动时的「上次未闭合」检测补写，标记 `endReason=unknown`）。
3. **片边界不重置故障计数**：`consecutiveDegraded`、`degraded` 总数跨片累加。
4. **停机时间计入可用性**：`availability = cumulativeUpMs / (plannedHours × 3600 × 1000)`，
   片与片之间的空档算 down，不允许「分片重置起点」。
5. **segment 预算**：`segmentBudget.limit = 每日次数上限 × 3`（上限需实测确认，暂记 3/天）。
   超预算直接判 L4 不通过，报告写「重启预算耗尽」而不是「可用性达标」。
6. **固定直播码模式的特殊处理**：该模式读不到 `platformHealth`，`segments[].platformHealth`
   记 `null`，并额外要求每个 segment 的 `push-finished` 事件与观众端抽查作为「真的在播」的证据；
   若 L4 的验收口径要求平台层数据，则必须用 Live API 模式，两者不能混算。

### 报告合并

`summarize-jsonl` 增加「多文件合并」模式：传入多个 segment 的 JSONL，输出一份包含
`segments[]`、`cumulativeUpMs`、`availability`、`observedFaults`、`segmentBudget` 的汇总，
并在表格里显式标注每段的起止时间与结束原因，避免读者把片边界误看成持续运行。

## Consequences

- 72h 证据由「主长跑 + 故障续跑」组成，报告必须逐段标注，不能只给一个百分比。
- 每日直播次数成为硬约束：如果 72h 内崩溃超过预算，L4 判失败，需要重新排期而不是「多试几次」。
- 崩溃后的续跑会把「故障恢复」也变成证据，这比纯 A 方案信息量更大。
- 状态文件是本机文件，不含任何凭证；`broadcastId` 属可公开标识，可以保留。
- 需要新增 `HOST_L4_STATE` / `HOST_PLANNED_HOURS` 两个配置项与相应实现，属于 P1 内的工具改动。

## Validation

1. **状态机单测**：新建 → 追加 → 未闭合检测 → 超预算拒绝 → 超时长停止，离线可测。
2. **合并报告单测**：两个 segment 的 JSONL 合并后，`availability` 与 `segments[]` 正确，
   且片边界的 down 被计入。
3. **短周期预演（2h）**：故意在 1h 处杀掉 ffmpeg 一次，确认重启后段号 +1、累计时长延续、
   报告标注 `endReason=crash`。
4. **72h 正式运行**：达到约定门槛且每次中断都有可定位日志与 `observedFaults` 记录。
5. 全部证据不含推流密钥、Token 或任何凭证。
