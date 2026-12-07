# CameraOperator 异常恢复与首版安全边界

更新日期：2026-12-05

## 1. 已确认的问题

CameraOperator 2.1.1 在隔离 Paper 26.2 中存在操作者异常断线缺陷：

- 操作者与摄像机玩家是不同玩家时，操作者退出只清理 operator 标识。
- 摄像机玩家没有被释放，仍处于插件设置的 Spectator/隐藏状态。
- 证据：[Run #14](https://github.com/OrzMC/OrzMCLive/actions/runs/47499782372)；[Run #47507939394](https://github.com/OrzMC/OrzMCLive/actions/runs/47507939394) 的日志再次显示操作者断线后，摄像机玩家没有收到新的恢复消息。
- 因此，当前版本不能将普通玩家作为另一个操作者的摄像机玩家投入生产。

## 2. CameraOperator 能力边界

基于 2.1.1 JAR 的静态检查和隔离运行：

| 能力 | 当前结论 |
|---|---|
| 固定机位 | 已验证 |
| 滑轨插值 | 已验证 |
| 隐藏独立摄像机玩家 | 已验证 |
| 正常 clear 后恢复 | 已验证 |
| 操作者异常断线后释放独立摄像机玩家 | 未通过 |
| 目标玩家第一人称 POV | 不支持；采用 Paper 原版 /spectate |
| 受支持的公开 Java API / Bukkit Service | 未发现 |
| 控制台/RCON 直接调用 /cam | 不支持；命令要求 Player |

## 3. 首版临时安全拓扑

在没有上游修复或独立恢复适配层之前，首版不允许将真实玩家分配为另一个操作者的摄像机玩家。

建议将职责分开：

1. **玩家 POV**：使用 Paper 原版 `/spectate <target>`，保留 Shift 退出。
2. **预设镜头**：CameraOperator 只用于固定机位和滑轨。
3. **摄像机账号**：CameraOperator 2.1.1 明确要求操作者与摄像机玩家必须是不同玩家；同账号分配会被拒绝（Run #47507939394）。因此“单个账号同时承担操作者和摄像机玩家”的方案不可用。
4. **模式切换**：同一账号不能同时承担原版玩家 POV 和 CameraOperator 预设镜头；切换前必须显式停止当前模式并检查恢复。
5. **生产门槛**：目前没有已验证的安全账号拓扑。操作者/摄像机玩家异常退出、Paper 重启、插件禁用和目标离线的恢复测试未通过前，不启用 CameraOperator 的独立 camera-player 分配。

Run #47507939394 的自分配断言通过，但这不代表异常恢复通过。

## 4. 恢复适配层设计约束

CameraOperator 2.1.1 没有受支持的公开 session API，不能将 private 字段反射当成长期集成接口。

若未来实现独立恢复适配层，必须满足：

- 仅接受结构化的、固定白名单动作，不暴露任意命令字符串或公网 RCON。
- 在摄像机状态切换前保存玩家原始快照；快照至少覆盖位置/世界、游戏模式、飞行权限与状态、隐身、无敌、碰撞、重力、速度、生命值、饥饿值、经验与物品栏等实际会被插件修改的状态。
- 快照必须有持久化会话 ID、操作者 ID、摄像机玩家 ID、创建时间和恢复状态，防止服务器崩溃后丢失恢复依据。
- 在操作者退出、摄像机玩家退出、目标死亡/重生、跨维度、插件禁用和服务器关闭时执行幂等恢复。
- 玩家重新加入时，如存在未完成快照，先恢复再允许开始新会话。
- 恢复失败必须有可观测日志与管理员告警；不得静默清除快照。
- 适配层不能假设 CameraOperator 内部状态已经清理；必须验证实际玩家状态。
- 不通过给摄像机账号 OP 来绕过权限边界。

## 5. 下一轮隔离验收

按以下顺序推进：

1. **自分配保护验证**：确认插件拒绝操作者将自己分配为 camera player（Run #47507939394 已验证）。
2. **持久化验证**：保存固定机位/滑轨，完整重启 Paper，再验证项目和镜头数据仍可列出并播放。
3. **恢复边界验证**：分别覆盖操作者退出、摄像机玩家退出、目标退出、死亡/重生、跨维度、插件禁用和服务器重启；测试框架需支持客户端重新连接，才能验证重连后的状态恢复。
4. **权限验证**：验证专用账号能否仅通过 `cameraoperator.admin` 使用必需功能，无需 OP；若不行，记录最小权限缺口。
5. **集成决策**：在操作者异常断线恢复缺陷修复并通过隔离回归前，不集成该分配模式；评估自有 Paper 摄像机控制实现或上游修复。

## 6. 当前结论

CameraOperator 2.1.1 可作为预设镜头原型，但尚未达到生产安全门槛。OrzMC Live 的硬性第一人称需求由原版 /spectate 满足；CameraOperator 仅作为可替换的预设镜头子系统。PR #2 保持 Draft，不合并。

## 7. Run #47507939394 结果

[Run #47507939394](https://github.com/OrzMC/OrzMCLive/actions/runs/47507939394) 的 T2 场景为 1 passed、0 failed。固定机位、滑轨、正常 `/cam camera clear`、操作者断线场景和同账号分配拒绝流程均执行完成。

**重要限制：** 操作者断线后截图中仍残留断线前的“已恢复”聊天消息；客户端日志显示该消息发生在再次分配摄像机之前，断线后没有新的恢复消息。因此截图不能作为恢复成功证据。该运行再次支持 Run #14 的异常恢复缺陷判断，但场景尚未把断线后的状态设为失败断言。


## 8. Run #47517977843：断线后恢复断言误匹配

[Run #47517977843](https://github.com/OrzMC/OrzMCLive/actions/runs/47517977843) 自动化结果显示 1 passed、0 failed，但第 65 步 `wait_for_log` 只在当前测试 reset 后的日志窗口内搜索，不会从第 64 步截图时刻开始搜索。因此它命中了先前 `/cam camera clear` 产生的恢复消息，形成伪 PASS。

`target_a` 客户端日志的事件顺序为：正常 clear 恢复消息 12:10:03；再次分配摄像机 12:10:05；操作者断线 12:10:12；断线后没有新的恢复消息。12:10:14 的截图仍无生命值/快捷栏 HUD，聊天记录仍显示“现在你是摄像机”的提示。该截图与日志再次确认异常恢复 FAIL。

已从 T2 场景移除不可靠的恢复消息等待步骤。fukurou 当前版本不支持按步骤设置日志游标；在具备可靠的事件后日志匹配或结构化玩家状态断言之前，不将 T2 的整体 1 passed 作为恢复通过证据。

## 9. Run #47519096721：fresh-server 断线恢复回归明确失败

[Run #47519096721](https://github.com/OrzMC/OrzMCLive/actions/runs/47519096721) 使用独立 fresh-server session，测试账号为 cam_rec_op 与 cam_rec_target。两名玩家成功加入，操作者模式激活，cam_rec_target 成功分配为摄像机玩家。随后服务端踢出 cam_rec_op。

断线后 cam_rec_target 在 8 秒内没有收到“已恢复状态”消息，恢复断言失败；失败截图显示生命值/快捷栏 HUD 仍未恢复。客户端日志时间线确认：12:26:48 cam_rec_target 收到进入摄像机模式消息，同一时刻 cam_rec_op 离开服务器；之后没有恢复消息。服务端日志也没有 CameraOperator 的 release/restore 记录。

该次运行汇总为 2 个场景、1 passed、1 failed：
- 普通 T2 smoke：PASS，固定机位、滑轨、正常 clear、自分配拒绝等既有断言通过。
- 独立断线恢复：FAIL，已经完成分配并确实触发操作者退出，失败点是目标玩家未恢复。

这是有效的缺陷复现，不是测试用户名、旧日志匹配或场景编排错误。Artifact 中保留了 result.json、两组客户端日志、服务端日志和失败截图。

## 10. 最小恢复适配层：设计提案，未授权实现

新增 [ADR-0003](../decisions/0003-cameraoperator-disconnect-recovery.md)，状态为 PROPOSED。推荐评审“自有 Paper 适配层包裹分配流程”的方案，但仓库仍遵循 design-only 约束，未添加插件/业务代码。

方案关键边界：
- 所有 camera-player 分配必须由适配层创建会话并先持久化状态快照；禁止绕过适配层直接执行裸 /cam camera。
- 不反射 CameraOperator 私有字段，不依赖未公开 API。
- 适配层维护自己的 session ledger，并对操作者退出、摄像机玩家退出、玩家重连、插件禁用和服务器关闭执行幂等恢复。
- 只恢复由本适配层创建且仍处于活动状态的会话，防止误改其他插件或普通玩家状态。
- 不给摄像机账号 OP，不开放公网 RCON，不暴露任意命令字符串。
- 在用户批准实现并通过隔离恢复回归前，CameraOperator 独立 camera-player 模式仍禁止用于生产。

## 11. 恢复适配层实现与隔离回归（2026-12-07）

实现位于 `plugin/camera-bridge`（插件名 `OrzMCCameraRecovery`，PR #4 Draft）。设计与验收细节见 [ADR-0003](../decisions/0003-cameraoperator-disconnect-recovery.md#implementation-status-2026-12-07-更新)。

关键结论：

1. **账本可读性是首要缺陷**：`YamlConfiguration#set(path, Map)` 把原始 `Map` 留在内存树，`getConfigurationSection` 返回 `null`，导致 Run #47790573291 中 `byOperator()` 返回 `none`。修复为显式 section 写入，并加离线回归测试。
2. **上游释放行为**：CameraOperator 2.1.1 的操作者退出只清 operator，不清 camera。适配层在操作者退出与 `clear` 时先下发 `cam camera clear`（`/cam camera` 只受 `cameraoperator.admin` 限制，`next`/`prev` 才需要 operator 模式），再按自身快照恢复，顺序为上游优先。
3. **上游只能支持单机位**：全局单一 `operatorId`/`cameraId`，`assignCamera` 会先 `releaseCamera()`。适配层因此拒绝并发会话；`/cam camera clear` 也是全局效果。
4. **快照必须自带校验**：恢复后比对实时玩家与快照，不匹配保持 `RECOVERY_PENDING`。出生无敌被排除在失败条件之外。
5. **持久化不依赖注册表**：位置/速度用基础类型结构，物品用 Base64 序列化字节，账本加载不会因缺世界或未知物品而失败。

隔离回归（[Run #47851359971](https://github.com/OrzMC/OrzMCLive/actions/runs/47851359971)，Paper 26.2 build 135 / Java 25）：

- 操作者断线恢复：PASS（`CAMERA_RECOVERY_VERIFY match=true`，服务端自证游戏模式/位置/物品栏与基线一致）。
- 正常 clear 与重复 clear、二次会话：PASS（幂等，终态行保持）。
- 目标离线：PASS（`RECOVERY_PENDING` 持久化；并发会话被拒绝）。
- 跨服务器进程重启的重连恢复：PASS（账本由第一个进程写入、第二个进程加载并恢复）。

仍未覆盖：目标死亡/重生、跨维度、摄像机账号最小权限、纯客户端重连交互（框架限制）、生产部署。P0 的“异常恢复/重连/重启/幂等”在隔离环境已具备可复现证据，但**生产启用仍需用户单独批准**。
