# OrzMC Live 架构图（可维护源文件）

> Mermaid 图表达逻辑关系，不代表具体网络协议或端口已定。视觉版图片资产存放于本目录 assets 子目录。

```mermaid
flowchart TB
  subgraph MP["媒体平面 Media Plane"]
    MC["Minecraft 摄像机客户端\n独立 Spectator 账号"]
    OBS["OBS Studio\n采集 · 编码 · 推流"]
    PLAT["直播平台\nBilibili / YouTube"]
    VIEW["观众观看\n共享同一直播流"]
    MC --> OBS --> PLAT --> VIEW
  end
  subgraph CP["控制平面 Control Plane"]
    PAPER["OrzMC 服务器\nPaper 26.2"]
    PLUGIN["OrzMC Live Plugin\n玩家状态事件 · 服务器状态"]
    BACK["OrzMC Live Backend\nAPI · WebSocket"]
    AUTH["权限与控制仲裁\n队列 · 3 分钟租约 · 管理员接管"]
    WEB["OrzMC Live Web\n直播页 · 玩家 · 地图 · 摄像机 · 管理"]
    MAP["BlueMap\n世界地图"]
    PAPER --> PLUGIN --> BACK
    BACK <--> AUTH
    BACK <--> WEB
    MAP --> WEB
  end
  PLUGIN -. "玩家/服务器状态" .-> BACK
  BACK -. "授权后的摄像机意图" .-> MC
  WEB -. "观众申请/控制请求" .-> BACK
  OBS -. "推流健康/状态探测" .-> BACK
```

## 读图要点
1. 所有观众共用平台分发的视频流，不为观众单独启动 Minecraft 客户端。
2. 摄像机客户端生成画面，OBS 编码推流；二者属于媒体链路。
3. Backend 统一仲裁摄像机控制权，Web 只提交业务请求。
4. Paper 插件采集游戏内权威状态，观众请求不直接穿透到游戏服。
5. 地图、直播和控制平面可分别降级。
