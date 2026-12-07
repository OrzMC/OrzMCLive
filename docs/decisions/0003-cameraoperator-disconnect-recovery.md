# ADR-0003：CameraOperator 操作者断线恢复适配方案

- Status: ACCEPTED（用户已授权实现；隔离运行验收仍未通过）
- Date: 2026-12-06
- Owners: OrzMC

## Context

CameraOperator 2.1.1 在 Paper 26.2 / Java 25 隔离环境中可完成固定机位、滑轨和正常 clear 恢复，但操作者异常退出时没有释放独立摄像机玩家。

证据：
- [Run #14](https://github.com/OrzMC/OrzMCLive/actions/runs/47499782372)：操作者被强制断开后，摄像机玩家仍处于摄像机状态。
- [Run #47517977843](https://github.com/OrzMC/OrzMCLive/actions/runs/47517977843)：旧恢复消息造成断言伪 PASS，时间戳和截图证明断线后没有恢复。
- [Run #47519096721](https://github.com/OrzMC/OrzMCLive/actions/runs/47519096721)：fresh-server 独立回归中，操作者和摄像机玩家均成功进入模式；踢出操作者后，摄像机玩家未收到恢复消息，断线后截图 HUD 仍隐藏。

JAR 静态检查未发现受支持的公开 session API 或 Bukkit Service。不能依赖反射访问私有字段。

## Options

### A. 继续使用 CameraOperator 2.1.1，不分配独立玩家

- 优点：不引入新的代码和维护面。
- 缺点：固定机位/滑轨无法安全使用独立摄像机玩家；功能受限。

### B. 由自有 Paper 适配层包裹摄像机分配流程（已批准）

- 仅允许通过适配层结构化命令创建/结束会话；不允许操作员直接使用裸 `/cam camera <player>`。
- 分配前持久化快照：UUID、位置、游戏模式、飞行、隐身/药水效果、无敌/碰撞/重力、生命/饥饿、经验、速度与物品栏等；最终字段以运行时变更审计为准。
- 适配层以玩家身份调用 CameraOperator 命令；不反射其私有状态。
- 自有会话账本记录 operator UUID、camera UUID、session ID、snapshot、phase、创建时间和恢复结果。
- 监听操作者退出、摄像机玩家退出、玩家重连、插件禁用和服务器关闭；恢复逻辑幂等。
- 仅恢复本适配层创建且仍未完成的会话，避免误改普通 Spectator 或其他插件管理的玩家。
- 不给摄像机账号 OP，不暴露 RCON，不接受任意命令字符串。

### C. 替换 CameraOperator 的独立摄像机实现

- 仅在 B 无法稳定隔离或上游不再维护时考虑。

## Decision

选择 B。用户于 2026-12-07 明确授权在 `OrzMC/OrzMCLive` 内新增独立 Paper 恢复适配插件及其隔离测试。

实现边界：
- 仅在本仓库的 `plugin/camera-bridge` 中实现。
- 不修改 `OrzMC/OrzMCPlugin`、`OrzMC/RealTime`，不连接或修改生产服务器。
- 所有集成测试仅在 GitHub Actions 临时 Paper 26.2 / Java 25 服务器运行。
- PR #2 保持 Draft、不合并；实现通过独立 Draft PR #4 评审。

## Consequences

- CameraOperator 2.1.1 的异常恢复仍是生产阻断项，直到隔离回归与状态保真验收通过。
- 所有摄像机玩家分配必须收口到适配层；裸用 `/cam camera` 不属于受支持路径。
- 实现必须验证快照持久化、插件加载顺序、插件关闭时序和重启/重连恢复。
- 编译通过仅证明 API 兼容与打包成功，不等于运行时恢复验收通过。

## Validation

最小验收顺序：
1. 正常分配后 operator quit，目标玩家恢复原始模式、位置和 HUD。
2. 正常 clear 与异常恢复重复调用不产生二次副作用。
3. 恢复前服务器重启，目标玩家重连后先恢复再进入新会话。
4. 操作者与目标分别退出/重连，不丢失会话账本。
5. 无 OP 的普通摄像机账号仅能调用适配层白名单能力。
6. 每个场景同时检查结构化状态、服务端日志和截图；单独聊天消息不能作为恢复通过证据。

通过标准：状态与快照一致、会话账本终态为 RESTORED、无残留隐身/Spectator 状态，且重复触发幂等。