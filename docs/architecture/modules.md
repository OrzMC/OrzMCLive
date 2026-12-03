# 模块边界与职责

## Paper Plugin
监听玩家加入/退出、维度切换、游戏模式变化等事件；低频采样位置、生命值；应用玩家公开观测偏好和排除策略；向 Backend 发布受限状态事件。它不负责直播编码、观众登录、队列仲裁或任意命令执行。

## Camera Client
使用独立 Spectator 账号连接游戏，执行 Backend 授权的摄像机意图，并上报在线状态、当前维度、目标玩家和能力状态。

候选抽象能力：`connect / disconnect / getStatus / followPlayer / setFirstPerson / setThirdPerson / moveTo / lookAt / followPath / switchDimension / reset`。这是产品能力目标，不代表 Paper API 或现有客户端原生支持全部能力。第一人称、自由镜头、FOV 和跨维度行为必须实测。

## OBS / Streaming
采集游戏画面、叠加信息和场景；编码并推流；自动重连和运行状态采集。OBS 故障不应影响 Paper。

## Backend
身份与角色权限、控制租约、申请队列、管理员接管；状态聚合、WebSocket 广播、摄像机适配器、健康检查、审计；限流、幂等、超时、重试和断线释放。

## Web
页面：Live、Players、Map、Camera、Admin。Web 只调用 Backend 受控 API，不持有游戏服密钥或直播平台推流密钥。

## BlueMap
提供地图渲染和可视化入口。玩家坐标是否公开由隐私策略决定；地图可用性不应成为直播前置条件。

## 依赖规则
- Paper Plugin 不依赖 Web。
- OBS 不依赖 Backend 才能持续推流。
- Web 不直接访问 Paper 控制台或 RCON。
- 摄像机执行端只接受受控、可审计的命令集合。
- 模块可独立重启，并定义重连与状态恢复行为。
