# ADR-0002：控制平面消息与租约安全契约

- Status: PROPOSED
- Date: 2026-12-03
- Owners: OrzMC

## Context

OrzMC Live 需要让 Paper Plugin、Camera Adapter、OBS Monitor 与 Backend 在家庭网络、云端和浏览器之间安全协作。必须防止伪造身份、过期命令、旧租约重放、重复执行和控制平面故障影响媒体链路。

## Options

1. 浏览器或各组件直接调用 RCON/控制台命令。
2. 所有组件经 Backend，使用统一消息信封、服务实例身份、能力白名单、命令 ACK、幂等键和租约代次。
3. 由各插件自行判断权限并直接互相调用。

## Decision

**待用户评审。** 当前推荐选项 2。Backend 是权限、租约、队列与命令有效性的唯一权威；执行端只接受有限能力意图，不接受任意命令字符串。家庭网络组件优先主动建立加密出站连接，不要求开放公网 RCON/控制端口。

控制命令应绑定 commandId、correlationId、expiresAt、idempotencyKey、leaseId 与单调递增 leaseGeneration，并区分 accepted 与 completed/failed。执行端重连后先上报真实状态和能力，再接受新命令。

## Consequences

- 统一权限仲裁和审计路径，避免浏览器直达游戏服。
- 需要维护服务实例身份、凭据轮换、协议版本和状态恢复机制。
- 需要明确命令超时与执行结果不确定的处理，避免盲目重试非幂等命令。
- 增加协议实现复杂度，但降低越权、重放和跨故障域耦合风险。
- 具体传输协议、认证机制、持久化窗口仍未确定。

## Validation

- 使用伪造身份、过期命令、旧租约代次、重复命令、越界参数进行负向测试。
- 测试连接断开、Backend 重启、执行端重连、快照重同步和命令超时。
- 确认浏览器无法访问 RCON、控制台或任意命令执行入口。
- 验证 Web/Backend 不可用时 OBS 直播链路继续工作。
