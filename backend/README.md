# Backend（规划）

独立控制平面：API、WebSocket、摄像机管理、控制队列、调度和监控。负责身份、授权、租约、审计和状态聚合；不承担视频转码。

- `api/`：HTTP API 边界。
- `websocket/`：状态广播与实时消息。
- `camera-manager/`：摄像机注册、能力和会话。
- `control-queue/`：申请队列与控制租约。
- `scheduler/`：自动摄影调度。
- `monitoring/`：健康状态与告警。

技术栈待决策。当前无实现代码。
