# Camera Recovery Adapter（OrzMCCameraRecovery）

CameraOperator 2.1.1 独立摄像机玩家的生命周期适配器。仅在 `OrzMC/OrzMCLive` 内使用，用于 P0 隔离验收，尚未批准生产部署。

## 1. 构建与测试

需要 Java 25 与 Maven。API 依赖固定为 Paper 26.2 stable（`26.2.build.129-stable`）。

```bash
cd plugin/camera-bridge
mvn --batch-mode clean verify
```

产物：`target/OrzMCCameraRecovery.jar`。

`verify` 会执行 `CameraSessionStoreTest`（纯离线，不启动服务器）：账本写入/读取、从磁盘重新加载、终态行、旧格式行、数组归一化共 10 个用例。该测试是 Run #47790573291 `operatorSession=none` 缺陷的回归保护。

## 2. 运行依赖

- Paper 26.2 / Java 25。
- CameraOperator 2.1.1 必须已安装且在加载顺序上先于本插件（`plugin.yml` 中 `depend: [CameraOperator]`）。
- 执行适配层命令的玩家需要 `orzmc.camera.manage` 与 CameraOperator 的 `cameraoperator.admin`。**目标摄像机玩家不需要任何 OP 权限。**
- 不允许绕过适配层直接使用 `/cam camera <player>`；否则不会写快照与账本。

## 3. 命令

| 命令 | 行为 |
|---|---|
| `/camera-recovery start <target>` | 先持久化目标快照与会话行（`PREPARED`），再以授权操作者身份下发 `cam camera <target>`，成功后置为 `ACTIVE` |
| `/camera-recovery status` | 输出该操作者当前会话 ID 与 phase，并写服务端日志 |
| `/camera-recovery clear` | 先通过 `cam camera clear` 释放 CameraOperator 自身状态，再恢复快照并置为 `RESTORED` |

`start` 的失败路径不会把玩家交给 CameraOperator：快照失败、账本写入失败或命令下发失败都会记录日志、给出玩家提示，并保持目标原始状态。

## 4. 会话账本

路径：`plugins/OrzMCCameraRecovery/sessions.yml`，结构为 `sessions.<sessionId>.<field>`。

行字段（schema v2）：

- 标识：`id`、`operator`（UUID 字符串）、`target`（UUID 字符串）、`createdAt`、`phase`、`restoredAt`、`restoreReason`。
- 快照：`snapshotVersion`、`gameMode`、`allowFlight`、`flying`、`invulnerable`、`collidable`、`gravity`、`invisible`、`health`、`food`、`saturation`、`exhaustion`、`level`、`exp`、`totalExperience`、`fireTicks`、`fallDistance`。
- 结构化位置/速度：`location.{world,worldName,x,y,z,yaw,pitch}`、`velocity.{x,y,z}`。
- 物品：`inventory`、`armor`、`offhand`（Paper `ItemStack.serializeItemsAsBytes` / `serializeAsBytes` 的 Base64 字符串；空手为 `""`）。
- 药水效果：`effects[]`，每项 `type`、`duration`、`amplifier`、`ambient`、`particles`、`icon`。

phase 状态机：`PREPARED → ACTIVE → RESTORED`，异常路径进入 `RECOVERY_PENDING`。`RESTORED` 为终态，`byOperator`/`byTarget` 不再返回该行，重启时也不会重新排队。

设计约束：

- 账本行一律写成显式 `ConfigurationSection`。`YamlConfiguration#set(path, Map)` 会把原始 `Map` 留在内存树中，`getConfigurationSection` 直到重新加载文件前都返回 `null`——这正是 Run #47790573291 中 `byOperator()` 返回 `none` 的根因。
- 读取同时兼容原始 `Map` 行、旧格式对象值（`Location`、`Vector`、`ItemStack[]`）与缺少 `id` 的行，UUID 匹配不区分大小写。
- 加载失败时账本进入 `degraded` 状态并**拒绝写入**，避免覆盖无法解析的恢复数据。
- 快照只使用基础类型、列表与 Base64 物品数据，因此加载账本不依赖世界或物品注册表；世界缺失只影响该行的位置恢复，不会让整个账本不可读。

## 5. 恢复触发与日志

| 触发 | 说明 |
|---|---|
| 操作者退出 | `PlayerQuitEvent`：先 `cam camera clear` 释放上游状态，再恢复在线目标；目标离线则保持 `RECOVERY_PENDING` |
| 目标退出 | 会话置为 `RECOVERY_PENDING` 并持久化 |
| 目标重新加入 | 加入后 1 tick 恢复待处理会话 |
| 操作者 `clear` | 释放上游状态后恢复，重复调用安全 |
| 插件禁用 / 服务器关闭 | 在线目标立即恢复，离线目标保留待处理状态 |
| 插件启用 | 非 `RESTORED` 会话重新入队为 `RECOVERY_PENDING` |

关键日志事件（均写入服务端日志，可被 CI 断言）：

- `CAMERA_RECOVERY_LEDGER_READY path=… exists=… sessions=… degraded=…`
- `CAMERA_RECOVERY_LEDGER_SAVED session=… operator=… target=… phase=… sessions=…`
- `CAMERA_RECOVERY_START session=… operator=… target=…`
- `CAMERA_RECOVERY_START_REJECTED … reason=operator-or-target-busy|other-session-active`
- `CAMERA_RECOVERY_STATUS operator=… session=… phase=… sessions=…`
- `CAMERA_RECOVERY_QUIT_LOOKUP player=… operatorSession=… ledgerSessions=…`
- `CAMERA_RECOVERY_TARGET_OFFLINE session=… phase=RECOVERY_PENDING`
- `CAMERA_RECOVERY_RELEASE_DISPATCH session=… reason=… dispatched=…`
- `CAMERA_RECOVERY_RESTORE_START` / `CAMERA_RECOVERY_RESTORE_SKIPPED`
- `CAMERA_RECOVERY_VERIFY session=… reason=… match=true|false … mismatch=…`
- `CAMERA_RECOVERY_RESTORED session=… target=… reason=…`

恢复后立即比对实时玩家与快照（位置、世界、游戏模式、隐身、无敌、饥饿、等级、生命、物品栏、盔甲、副手）。比对失败不会标记 `RESTORED`，而是保留 `RECOVERY_PENDING` 并写 `SEVERE` 日志，避免虚假完成。

## 6. 单会话约束

CameraOperator 2.1.1 只有一个全局 `operatorId`/`cameraId` 对，`assignCamera` 会先 `releaseCamera()` 释放上一台摄像机。因此适配层只允许一个非终态会话，第二个 `start` 会被拒绝并记录 `CAMERA_RECOVERY_START_REJECTED`。多路并发摄像机不在 P0 范围内。

## 7. 已知限制（未通过项仍为 BLOCKED）

- 目标死亡/重生、跨维度、以及 CameraOperator 内部 `cameraState` 与适配层快照冲突的组合场景尚未验证。
- 目标重连恢复的**端到端**场景依赖测试框架能重新连接被踢出的客户端；固定版本 fukurou 不支持，当前以冷启动账本恢复（T5）覆盖同一代码路径。
- 恢复只在适配层自己的账本范围内生效；不尝试修复 CameraOperator 内部状态以外的其他插件状态。
- 本适配器不是生产方案：未做多插件状态冲突、性能和多会话评估，也未获生产部署授权。

## 8. 隔离验收证据

详见 `docs/decisions/0003-cameraoperator-disconnect-recovery.md` 与 PR #4。所有运行均在 GitHub Actions 临时 Paper 26.2 / Java 25 服务器上执行，不连接生产服务器。
