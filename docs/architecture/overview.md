# 总体架构

## 架构原则

系统分为控制平面（Control Plane）和媒体平面（Media Plane）。二者通过状态与控制接口协作，但故障域和运行路径相互独立。

## 媒体平面

`Minecraft Camera Client → ffmpeg（采集/编码/推流）→ YouTube`（首版，ADR-0006 已采纳）

- 独立摄像机客户端连接 Paper 服务器并渲染真实游戏画面。
- 首版用 ffmpeg 直采直推替代 OBS（ADR-0006）；OBS 路径推迟，不是首版前置。
- 第一阶段仅 YouTube 单平台，Bilibili 冻结（ADR-0005 D3）。
- 不部署自建媒体服务器；健康必须分层监测（编码/传输/平台/观众），平台层以 `liveStreams.healthStatus` 或观众端探针为准。
- 实现位于 `streaming/`，当前进度见[路线图](../roadmap/README.md)。

## 控制平面

`Paper Plugin → Backend API/WebSocket → Web Application`

Backend 负责：
- 接收服务端玩家和服务器状态事件。
- 维护摄像机在线状态和能力状态。
- 进行身份认证、权限校验、控制租约和队列仲裁。
- 向摄像机适配器下发白名单控制意图。
- 向 Web 客户端广播状态。
- 记录审计事件和健康状态。

Web 不直接连接 RCON，不直接向 Paper 发任意命令，也不直接控制 OBS。

## 数据与状态边界

- Paper 是游戏内玩家状态的权威来源。
- Backend 是控制权、队列、会话和平台状态聚合的权威来源。
- 摄像机客户端是实际视角执行与画面生成的执行端。
- OBS 是编码与推流执行端；平台侧播放健康需通过额外探测确认。
- BlueMap 负责地图渲染，不替代 Paper 的权威状态采集。

## Mermaid 架构图

详见 [diagram.md](diagram.md)。该图是可维护的架构源文件；最终版视觉架构图作为补充资产存放于 `docs/architecture/assets/`。

## 部署边界（初步）

| 节点 | 组件 |
|---|---|
| OrzMC 游戏主机 | Paper、OrzMC Live 插件、BlueMap |
| 摄像机/直播主机 | Minecraft Camera Client、ffmpeg、宿主编排/进程守护 |
| 云端 ECS | Backend、Web、反向代理、监控接入 |
| Cloudflare | DNS、HTTPS、基础访问防护 |

避免将 Paper、摄像机客户端和 OBS 全部挤占在当前 16GB 游戏服务器主机上。最终部署位置需经过资源与网络实测。
