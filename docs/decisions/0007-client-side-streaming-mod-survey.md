# ADR-0007：Java 版客户端内嵌推流 mod 调研（是否存在成熟免费方案）

- Status: ACCEPTED（调研结论；不采用现成 mod 路线）
- Date: 2026-12-08（调研于 Modrinth / GitHub 公开 API）
- Owners: OrzMC
- 关联：[ADR-0006](0006-capture-and-push-route.md)

## Context

用户提问：是否存在**已经成熟且免费**的 mod，可以在 Java 版客户端内直接直播，从而省掉 OBS / ffmpeg 这个独立进程？

这个问题决定 P1 的采集路线是否需要重写，因此必须用可复核的数据回答，而不是凭印象。

## 调研方法（可复核）

### Modrinth

`GET https://api.modrinth.com/v2/search?query=<q>&limit=10..15&facets=[["project_type:mod"]]`
（`User-Agent: orzmc-research/1.0`）

关键词与命中总数：

| 关键词 | 总命中 | 与"客户端推流"相关的命中 |
|---|---|---|
| `rtmp` | 76（与 obs/stream 混检） | 0 |
| `rtmp server` | 0 | 0 |
| `twitch` | 见下 | 0（均为聊天/互动） |
| `stream` / `streaming` | 25 | 0（隐身、状态、音乐流） |
| `broadcast` | — | 0（语音广播、公告） |
| `obs` | — | 仅 `OBSCraft`：**控制** OBS，仍需 OBS |
| `youtube` | 198 | 均为聊天/装饰/按钮，非推流 |
| `replay` / `record` / `capture` | 76 / 192 / 144 | `ReplayMod` 等为**录制/回放**，非直播 |

### GitHub

`GET https://api.github.com/search/repositories?q=<q>&sort=stars`

| 关键词 | 总命中 | 代表项目 | 实际功能 |
|---|---|---|---|
| `minecraft rtmp mod` | 2 | `gbti-network/jockey-radio`（3★） | 游戏内电台**接收** RTMP 音频 |
| `fabric mod rtmp stream` | 1 | 同上 | 同上 |
| `minecraft twitch stream mod` | 15 | `TwitchSpawn`(55★)、`minecraft-crowdcontrol`(28★)、`StreamChatMod`(13★) | 观众互动 / 聊天中继 |
| `minecraft ffmpeg stream mod` | 1 | `theorzr/fabric-webstreamer`(20★) | 游戏内**播放** HLS 网页，非推流 |

### 结论性事实

**没有任何项目把"Java 客户端画面编码并推送到 RTMP/YouTube/Twitch"作为功能。**
社区的标准做法仍然是 OBS（或类似采集器）+ 窗口捕获；mod 生态里只有录制（ReplayMod/Flashback）、
聊天/互动集成、以及"控制 OBS"（OBSCraft）三类。

## Why no mature mod exists（原因分析）

1. **需要内嵌编码器**：要在客户端内推流，必须绑定 x264/硬件编码与 FLV/RTMPS 协议栈；跨 Windows/macOS/Linux 的原生库分发与崩溃处理成本高。
2. **版本矩阵极重**：Fabric/NeoForge × MC 版本 × 映射表，每个 MC 大版本都要重新构建；编码器库还要跟随平台更新。
3. **收益不明确**：OBS 已解决采集+编码+重连+多源，社区没有重新实现的动机。
4. **风险不对称**：mod 崩溃 = 客户端崩溃 = 直播中断且难隔离；独立编码进程崩溃可以单独重启，客户端继续运行。

## Decision

**不采用现成 mod 路线**（不存在成熟免费方案），保持 [ADR-0006](0006-capture-and-push-route.md) 的
**ffmpeg 直采直推**方案。

同时明确："少一个进程"不是当前优化目标。进程隔离（编码器崩溃不影响游戏客户端、可独立限流与重启、
与 MC 版本解耦）在当前阶段比"少一个进程"更有价值。

## Consequences

- P1 采集路线不变：`Minecraft 客户端 + ffmpeg`，单平台 YouTube。
- 若将来出现成熟 mod，或 `gdigrab`/`x11grab` 的窗口捕获被证明不可靠，则重新评估：
  - 优先寻找"客户端内直接读 framebuffer 并输出到本地管道"的 mod，把编码仍交给 ffmpeg；
  - 只有在找不到且捕获问题无法规避时，才考虑自研（成本见下）。
- 自研内嵌推流的成本（供未来决策参考）：原生编码器绑定、协议栈、三平台构建、崩溃与重连、
  CPU/GC 与游戏渲染争抢、mod 分发与审核。预计是"周–月"级别，不适合 P1。

## Validation

- 调研可复核：任何人可用上述 API 与关键词重跑，命中与结论应一致。
- 若结论发生变化（出现成熟方案），必须补充：项目许可证、支持的 MC/loader 版本、最后发布时间、
  下载量、是否真正推流（而非播放/录制）、以及在本仓库隔离环境中的实测证据。

## Unresolved

- 是否需要在本仓库记录一份"候选 mod 观察名单"，以便未来复核（可选，非阻塞）。
