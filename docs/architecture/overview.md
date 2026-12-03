# 总体架构

## 架构原则

系统分为控制平面（Control Plane）和媒体平面（Media Plane）。二者通过状态与控制接口协作，但故障域和运行路径相互独立。

## 媒体平面

`Minecraft Camera Client → OBS Studio → RTMP/RTMPS → Bilibili / YouTube`

- 独立 Spectator 客户端连接 Paper 服务器并渲染真实游戏画面。
- OBS 采集画面、合成场景、编码 H.264/AAC 并推流。
- 第一阶段 OBS 直接多平台推流，不先部署自建媒体服务器。
- 需要独立监测 OBS 编码状态、推流连接状态以及平台侧实际视频帧更新时间。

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
| 摄像机/直播主机 | Minecraft Camera Client、OBS、进程守护 |
| 云端 ECS | Backend、Web、反向代理、监控接入 |
| Cloudflare | DNS、HTTPS、基础访问防护 |

避免将 Paper、摄像机客户端和 OBS 全部挤占在当前 16GB 游戏服务器主机上。最终部署位置需经过资源与网络实测。
