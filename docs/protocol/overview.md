# 接口与事件协议草案

> 定义逻辑消息类别，不锁定具体 JSON 字段、端口或序列化实现。实现前需评审版本化、鉴权和兼容策略。

## 逻辑通道
1. Paper Plugin → Backend：玩家与服务器状态事件。
2. Backend → Camera Adapter：已授权摄像机意图。
3. Camera Client → Backend：摄像机能力、状态和执行结果。
4. OBS Monitor → Backend：OBS 编码/推流健康状态。
5. Web → Backend：查询、控制申请、租约内控制请求。
6. Backend → Web：状态快照、增量事件、队列和租约变化。

## 事件类别
- `player.joined` / `player.left`
- `player.state.updated`
- `player.dimension.changed`
- `server.health.updated`
- `camera.status.changed`
- `camera.command.accepted` / `camera.command.completed` / `camera.command.failed`
- `control.requested` / `control.granted` / `control.expired` / `control.revoked`
- `stream.health.updated`

## 通用消息约束
建议包含 `schemaVersion`、`eventId`、`occurredAt`、`source`、`correlationId`、`payload`。控制请求还需身份、权限上下文、租约 ID、请求 ID、目标对象和有效期。敏感字段不得进入公开 WebSocket 广播。

## 状态同步
初次连接先获取完整快照，再接收增量事件；增量应可检测重复、乱序和缺口；断线重连后按游标恢复，无法恢复时重新拉取快照。采样状态允许合并或丢弃过期数据；控制命令不得静默丢失。关键命令需明确 ACK、超时、失败原因和幂等语义。

## 待决策
REST 与 WebSocket 边界、Paper Plugin 到 Backend 的认证方式、摄像机控制通道、消息持久化/队列/保留策略、协议兼容窗口和版本淘汰机制。
