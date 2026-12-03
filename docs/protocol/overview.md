# 接口与事件协议草案

> 本文概述逻辑消息类别。字段、ACK、租约代次、安全和恢复规则详见[控制平面协议契约](control-plane-contract.md)。

## 逻辑通道
1. Paper Plugin → Backend：玩家与服务器状态事件。
2. Backend → Camera Adapter：已授权摄像机意图。
3. Camera Client / Adapter → Backend：摄像机能力、状态和执行结果。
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
建议包含 `protocolVersion`、`messageId`、`messageType`、`source`、`sentAt`、`correlationId`、`payload`。服务身份必须由已认证连接建立，不可信任 payload 自报身份。控制命令需要 commandId、租约 ID 与代次、有效期、幂等键、能力名称和受限参数。

## 状态同步
初次连接先获取完整快照，再接收带序号的增量事件；增量应可检测重复、乱序和缺口；断线重连后按游标恢复，无法恢复时重新拉取快照。采样状态允许合并或丢弃过期数据；控制命令不得静默丢失。关键命令需明确 ACK、超时、失败原因和幂等语义。

## 安全边界
Backend 是权限、租约和命令有效性的唯一权威。浏览器不得连接 RCON、控制台或任意命令接口。Paper、Camera Adapter、OBS Monitor 优先主动建立加密出站连接。控制端只接受能力白名单，不接受任意命令字符串。

## 待决策
REST 与 WebSocket 边界、服务实例认证方案、状态事件持久化/队列/保留策略、协议兼容窗口和版本淘汰机制。Camera Adapter 的能力必须基于 P0 实测结果，不得从候选插件功能列表直接推断。
