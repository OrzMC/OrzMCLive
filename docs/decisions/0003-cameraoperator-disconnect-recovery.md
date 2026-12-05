# ADR-0003：CameraOperator 操作者断线恢复适配方案

- Status: PROPOSED（待用户评审；未授权实现）
- Date: 2026-12-06
- Owners: OrzMC

## Context

CameraOperator 2.1.1 在 Paper 26.2 / Java 25 隔离环境中可完成固定机位、滑轨和正常 clear 恢复，但操作者异常退出时没有释放独立摄像机玩家。

证据：
- [Run #14](https://github.com/OrzMC/OrzMCLive/actions/runs/47499782372)：操作者被强制断开后，摄像机玩家仍处于摄像机状态。
- [Run #47517977843](https://github.com/OrzMC/OrzMCLive/actions/runs/47517977843)：旧恢复消息造成断言伪 PASS，时间戳和截图证明断线后没有恢复。
- [Run #47519096721](https://github.com/OrzMC/OrzMCLive/actions/runs/47519096721)：fresh-server 独立回归中，操作者和摄像机玩家均成功进入模式；踢出操作者后，摄像机玩家未收到恢复消息，断线后截图 HUD 仍隐藏；1 个普通 smoke 场景通过、1 个恢复场景失败。

JAR 静态检查未发现受支持的公开 session API 或 Bukkit Service。不能依赖反射访问私有字段。仓库当前为 design-only，AGENTS.md 明确禁止未经用户授权启动实现。

## Options

### A. 继续使用 CameraOperator 2.1.1，不分配独立玩家

- 优点：不引入新的代码和维护面。
- 缺点：固定机位/滑轨无法安全使用独立摄像机玩家；功能受限。
- 风险：误操作仍可能把玩家留在异常状态。

### B. 由自有 Paper 适配层包裹摄像机分配流程（推荐评审）

- 仅允许通过适配层的结构化命令创建/结束会话；不允许操作员直接使用裸 /cam camera <player>。
- 分配前持久化快照：玩家 UUID、世界与位置、游戏模式、飞行状态、隐身/药水效果、无敌/碰撞/重力、速度、生命/饥饿、经验和物品栏等；最终字段以实际变更审计为准。
- 适配层以玩家身份调用 CameraOperator 命令（其命令不接受控制台/RCON sender）；不反射其私有状态。
- 自有会话账本记录 operator UUID、camera UUID、session ID、snapshot、phase、创建时间和恢复结果。
- 监听操作者退出、摄像机玩家退出、玩家重连、插件禁用和服务器关闭；恢复逻辑幂等，先恢复再允许新会话。
- 仅在已确认目标玩家确实处于本适配层创建的会话时恢复，避免误改普通 Spectator 或其他插件管理的玩家。
- 不给摄像机账号 OP，不暴露 RCON，不接受任意命令字符串。
- 优点：不依赖 CameraOperator 私有字段，可独立验证恢复流程。
- 缺点：所有分配入口必须收口到适配层；快照持久化、与 CameraOperator 的状态交互和版本兼容需要额外测试。

### C. 替换 CameraOperator 的独立摄像机实现

- 优点：状态和生命周期完全自有。
- 缺点：超出当前最小修复范围，需重新实现固定机位/滑轨控制。
- 仅在 B 无法稳定隔离或上游不再维护时考虑。

## Decision

待用户评审。当前不进入实现。

临时安全规则：在异常恢复通过前，禁止将真实玩家分配为另一个操作者的独立 camera player。原版 /spectate 第一人称 POV 与 CameraOperator 预设镜头分开验收。

## Consequences

- CameraOperator 2.1.1 的异常恢复是生产阻断项。
- 若选择 B，控制面必须将摄像机分配操作限制在适配层内；直接裸用 /cam camera 不属于受支持路径。
- 需要明确快照字段、持久化存储、插件关闭时序和玩家重连恢复策略。
- 不修改 OrzMC/OrzMCPlugin、OrzMC/RealTime，不接触生产服务器。

## Validation

若用户批准 B，首轮隔离验收只覆盖最小闭环：
1. 正常分配后 operator quit，目标玩家恢复原始模式、位置和 HUD。
2. 正常 clear 与异常恢复重复调用不产生二次副作用。
3. 恢复前服务器重启，目标玩家重连后先恢复再进入新会话。
4. 操作者与目标分别退出/重连，不丢失会话账本。
5. 无 OP 的普通摄像机账号仅能调用适配层白名单能力。
6. 每个场景同时检查结构化状态、服务端日志和截图；单独聊天消息不能作为恢复通过证据。

通过标准：状态与快照一致、会话账本终态为 RESTORED、无残留隐身/Spectator 状态，且重复触发幂等。