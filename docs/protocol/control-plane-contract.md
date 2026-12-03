# 控制平面协议契约（设计草案）

状态：PROPOSED；仅定义逻辑契约，不代表已选定传输库或进入实现。

## 目标与边界

定义 Paper Plugin、Backend、Camera Adapter、Web 和 OBS Monitor 之间可认证、可追踪、可恢复的消息行为。Backend 是权限、租约、队列和命令有效性的唯一权威。执行端只能执行有限能力，不接受任意 Minecraft 命令、控制台文本或 RCON 请求。

## 连接方向

| 发起方 | 接收方 | 方向 | 建议通道 |
|---|---|---|---|
| Paper Plugin | Backend | 出站 | TLS WebSocket 或 HTTPS |
| Camera Adapter | Backend | 出站 | TLS WebSocket |
| OBS Monitor | Backend | 出站 | HTTPS / WebSocket |
| Web | Backend | 入站 | HTTPS + WSS |

优先由家庭网络内的组件主动建立到 Backend 的加密出站连接，不要求向家庭网络开放控制端口。传输协议仍待 ADR 确认。

## 消息信封

所有消息统一包含：

| 字段 | 类型/约束 | 用途 |
|---|---|---|
| `protocolVersion` | string | 协议主/次版本 |
| `messageId` | UUID | 单条消息唯一标识 |
| `messageType` | string | 消息类型 |
| `source` | string | 已注册实例身份，不接受客户端自报身份作为认证 |
| `sentAt` | UTC 时间 | 发送时间 |
| `correlationId` | UUID | 关联请求、命令和结果 |
| `payload` | object | 类型化负载 |

认证身份必须来自 TLS 凭据/服务端会话，不可由 payload 中的 userId 或 source 字符串替代。禁止在消息、日志和错误响应中写入密码、令牌或直播密钥。

## 控制命令生命周期

命令状态：

1. `requested`：观众或管理员提交意图。
2. `authorized`：Backend 校验角色、租约、目标、参数和限流。
3. `dispatched`：Backend 将命令发送给当前注册的 Camera Adapter。
4. `accepted`：执行端确认已接收并通过本地能力校验。
5. `completed` 或 `failed`：执行端返回最终结果。
6. `expired` / `cancelled` / `superseded`：命令未执行或已失效。

命令至少携带 `commandId`、`correlationId`、`leaseId`、单调递增的 `leaseGeneration`、`issuedAt`、`expiresAt`、`idempotencyKey`、`capability` 和受限参数。执行端必须拒绝过期命令、旧租约代次命令、未知能力和超出范围的参数。

超时不等于执行失败：Backend 应查询执行端状态或等待最终结果，不应盲目重发非幂等动作。重复的幂等命令返回原结果；每个命令均需可追踪审计。

## 能力模型

第一版只允许抽象意图，不暴露底层插件命令：

- `camera.setPreset`
- `camera.followPlayer`
- `camera.startPath`
- `camera.stopMotion`
- `camera.returnToAuto`
- `camera.reset`

这些是候选能力名，不代表 CameraOperator 已支持。每个 Adapter 启动时上报能力清单、版本、参数约束和当前状态；Backend 只调度双方协商且已启用的能力。禁止 `executeCommand`、任意命令字符串、任意坐标传送等通用逃生口。

## 租约与并发控制

- 普通观众同一时刻最多一个有效控制租约，默认 180 秒。
- 续租需要持有当前租约且会话仍在线；管理员接管会递增 `leaseGeneration` 并使旧租约立即失效。
- 每条控制命令绑定租约 ID 和代次；执行端只接受当前代次，防止旧消息在重连后重放。
- 断线、过期、撤销、管理员接管均需产生可审计事件。
- 观众刷新页面不自动继承控制权；是否支持会话恢复另行决策。

## 状态同步与恢复

- 首次连接先取完整快照，再订阅增量事件。
- 快照带 `snapshotVersion`；增量带单调递增的 `streamSequence`。
- 客户端检测重复、乱序或序列缺口；在保留窗口内按游标续传，超出窗口则重新取快照。
- 玩家坐标等高频状态允许合并，只保留最新值；命令、权限、租约、审计事件不得静默丢弃。
- 重连后执行端必须先上报实例身份、能力和当前真实状态，再接受新控制命令。
- Backend 重启后租约默认失效，除非未来 ADR 明确批准持久化恢复策略。

## 安全要求

- TLS；服务实例独立身份与可轮换凭据；最小权限和凭据撤销。
- 观众身份认证与服务实例认证分离。
- Web 端限流、CSRF 防护（Cookie 会话场景）、Origin 校验、消息大小限制。
- 控制意图按能力白名单、参数范围和目标权限校验。
- 时间戳、过期时间、唯一 ID、租约代次共同抵御重放。
- 敏感操作审计；日志脱敏；不向观众广播内部地址、认证信息或原始错误堆栈。

## 待决策

- WSS 长连接与 HTTPS 命令投递的最终分工。
- 服务实例认证采用 mTLS、短期签名凭据还是托管身份。
- 状态事件持久化窗口、离线缓冲和审计保留期。
- Camera Adapter 的真实执行 API 与能力命名，必须等待 P0 实测。
- Backend 重启时租约全部失效是否作为正式策略。
