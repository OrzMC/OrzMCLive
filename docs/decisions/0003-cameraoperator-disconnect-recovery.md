# ADR-0003：CameraOperator 操作者断线恢复适配方案

- Status: ACCEPTED（用户已授权实现；隔离 P0 回归已通过；用户于 2026-12-08 批准 P0 技术路线；生产部署仍未批准，见文末 Implementation status）
- Date: 2026-12-06（2026-12-07 更新）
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

---

## Implementation status（2026-12-07 更新）

- Status: ACCEPTED（实现与隔离回归已通过；生产部署仍未批准）
- 实现位置：`plugin/camera-bridge`（插件名 `OrzMCCameraRecovery`）
- PR：[#4](https://github.com/OrzMC/OrzMCLive/pull/4)，保持 Draft
- 最新全绿隔离回归：[Run #47851359971](https://github.com/OrzMC/OrzMCLive/actions/runs/47851359971)

### 1. 会话账本写入/读取不一致（Run #47790573291 的 `operatorSession=none`）

根因（已用离线复现证明，不是猜测）：

- `YamlConfiguration#set(path, Map)` 把原始 `Map` 直接留在内存配置树中，不会转换成 `ConfigurationSection`。
- `getConfigurationSection(row)` 因此对该行返回 `null`，`sessions()` 读到 0 行，`byOperator()` 返回 `none`。
- 同一份数据写入磁盘后重新加载是正确的——所以账本一直都在，只是进程内不可读；插件运行期间不会重新加载，故恢复永远找不到会话。

修复与回归保护：

- 账本行改为显式 `ConfigurationSection` 写入（递归把嵌套 `Map` 写成子 section），保证内存树与磁盘树同形。
- 读取侧同时兼容原始 `Map` 行、旧格式对象值（`Location`、`Vector`、`ItemStack[]`）与缺少 `id` 的行；UUID 匹配改为大小写不敏感。
- 加载失败时进入 `degraded` 状态并**拒绝写入**，避免覆盖无法解析的恢复数据。
- `CameraSessionStoreTest` 10 个离线用例覆盖：写入后立即可查、phase 更新可见、磁盘重新加载、终态行、数组归一化、嵌套值与容器往返、旧格式行、缺 `id` 行、缺 `id` 拒绝、字段删除。修复前同一测试集 7/10 失败（`save() must produce exactly one readable ledger row ==> expected: <1> but was: <0>`）。

### 2. 快照持久化改为不依赖注册表

- 位置与速度改存基础类型结构（`world` UUID + `worldName` + 坐标），不再依赖 `Location` 反序列化时的世界查找。
- 物品栏、盔甲、副手改用 Paper `ItemStack.serializeItemsAsBytes` / `serializeAsBytes` 的 Base64 串（空手为 `""`；Paper 拒绝序列化空物品，这是 Run #47843818607 中 `start` 直接抛异常的原因）。
- 结果：账本加载不再依赖世界或物品注册表，缺失世界只影响该行的位置恢复；恢复侧对数组/列表两种形态都能读取。

### 3. 恢复结果自我校验

`restore` 之后立即把实时玩家与快照比对（世界、位置、游戏模式、隐身、无敌、饥饿、等级、生命、物品栏、盔甲、副手），写 `CAMERA_RECOVERY_VERIFY … match=… mismatch=…`。比对失败**不会**标记 `RESTORED`，而是保留 `RECOVERY_PENDING` 并写 `SEVERE` 日志，防止虚假完成。加入阶段保护（出生无敌）不算失败，只在快照要求无敌而实际未生效时才算。

### 4. 上游状态释放

CameraOperator 2.1.1 在操作者退出时只调用 `clearOperator()`，不清 `cameraId`/`cameraState`；`/cam camera clear` 会调用 `releaseCamera()` 并恢复 CameraOperator 自己的 `PlayerState`（位置、模式、隐身、无敌、碰撞、重力、飞行）。适配层因此在操作者退出（仍在线的同一 tick 内）与 `clear` 时先下发 `cam camera clear`，再按自己的快照恢复，顺序为先上游、后适配层。`/cam camera` 子命令不受 `requireOperator` 限制，只受 `cameraoperator.admin` 权限限制（字节码核对）。

### 5. 单会话约束（新发现）

CameraOperator 2.1.1 只有一组全局 `operatorId`/`cameraId`，`assignCamera` 会先 `releaseCamera()`。因此多路并发摄像机不可行，适配层改为只允许一个非终态会话，第二个 `start` 记录 `CAMERA_RECOVERY_START_REJECTED` 并拒绝。T6（多会话隔离）因此**不适用**，改为验证"第二个会话被拒绝"。

### 6. 隔离验收结果（Run #47851359971）

所有场景在 GitHub Actions 临时 Paper 26.2 build 135 / Java 25 服务器执行，CameraOperator 2.1.1 校验 SHA-256，未连接生产服务器。

| 场景 | 结果 | 关键证据 |
|---|---|---|
| `camera-recovery-operator-disconnect`（T1+T2） | PASS | `QUIT_LOOKUP … operatorSession=b229970f…/ACTIVE`；`RELEASE_DISPATCH … dispatched=true`；`VERIFY … match=true gameMode=SURVIVAL pos=10.50,-60.00,8.50 mismatch=none`；`RESTORED reason=operator-quit`；服务端自证 `CAMERA_RECOVERY_CHECK gamemode/pos-x/pos-y=matches-baseline`、`inventory=diamond-3` |
| `camera-recovery-operator-clear`（T3） | PASS | 两轮 start→clear：`VERIFY match=true`（CREATIVE / ADVENTURE）；`LEDGER_SAVED … phase=RESTORED sessions=1|2`；重复 clear 返回 `No active recovery session.`；终态 `sessions=2` |
| `camera-recovery-target-offline`（T4a） | PASS | `TARGET_OFFLINE … phase=RECOVERY_PENDING`；账本持久化 `phase=RECOVERY_PENDING`；两个 `START_REJECTED`（`operator-or-target-busy`、`other-session-active`） |
| `camera-recovery-restart-seed` + `-recover`（T5） | PASS | 第一个服务器进程留下 `phase: RECOVERY_PENDING` 的账本（CI 直接校验文件内容）；第二个全新服务器进程加载后 `LEDGER_READY exists=true sessions=1 degraded=false`、`interrupted sessions queued for recovery: 1`、`VERIFY … reason=target-rejoin match=true gameMode=CREATIVE mismatch=none`、`RESTORED reason=target-rejoin` |
| `CameraSessionStoreTest`（离线） | PASS | 10/10 用例（修复前 7 个失败） |

### 7. 仍未覆盖（保持 待决策 / BLOCKED）

- **目标重连的端到端交互**：固定版本 fukurou 无法在场景内重新连接被踢出的客户端。T5 以"账本跨进程 + 重连即恢复"的同一条代码路径覆盖；纯客户端重连交互仍待框架支持。
- **服务器进程内真实重启**：fukurou 的 `fresh-server` 会清空 `server/` 目录（包含插件数据），因此 T5 采用"提取账本 → `server-files` 注入 → 新进程"的方式复现同一持久化路径。生产环境还涉及世界不被重建的差异。
- **目标死亡/重生、跨维度**：未验证。
- **摄像机账号最小权限（无 OP）**：本次未验证；测试中的操作者账号为 OP（CameraOperator `cameraoperator.admin` 默认 OP），目标账号无 OP。
- **多会话/多摄像机**：上游只支持一组全局 pair，P0 明确不支持。
- **性能与并发**：未评估。
- **生产部署**：未批准；在用户明确批准前不得用于生产。

---

## Iteration 1–2 evidence（2026-12-08）

- 运行：[Run #47959271082](https://github.com/OrzMC/OrzMCLive/actions/runs/47959271082)（7/7 job 全绿，Paper 26.2 build 135 / Java 25）
- 本轮未修改适配器行为：只新增隔离场景，用来确认组合能力并复现一个尚未决策的缺陷。

### T6 — 适配层会话内的预设镜头播放（PASS）

场景 `game-test/scenarios/camera-recovery-preset-playback.json`：操作者保存固定机位与滑轨 → `/cam operator` → 适配层 `start` → 播放两类预设 → 踢出操作者 → 恢复。

证据：

- `CAMERA_RECOVERY_CHECK preset-fixed=camera-x-8`、`preset-fixed=camera-y-minus58`、`preset-fixed=height-changed`：摄像机玩家确实被移动到保存的机位（x=8、y=-58，且与基线高度不同）。
- `CAMERA_RECOVERY_CHECK preset-slider=inside-path`：滑轨播放期间摄像机 x 位于路径区间内。
- 恢复：`CAMERA_RECOVERY_VERIFY … reason=operator-quit match=true pos=10.50,-60.00,8.50 mismatch=none`、`CAMERA_RECOVERY_RESTORED reason=operator-quit`。
- 服务端自证恢复后状态与基线一致：`preset-gamemode=matches-baseline`、`preset-pos-x=matches-baseline`、`preset-inventory=diamond-3`。

结论：受限调用路径（适配层分配 + 操作者命令）不破坏 CameraOperator 2.1.1 的固定机位与滑轨能力，且断线恢复在该组合下成立。此前 B 类验证是裸用 `/cam`，本项补齐了“收口到适配层之后仍可用”的证据。

### T7 — 目标死亡/重生不触发恢复（缺陷已复现，待决策）

场景 `game-test/scenarios/camera-recovery-respawn-repro.json`：`gamerule immediate_respawn true` → 适配层 `start` → `/kill <target>` → 观察。

证据（[Run #47959271082](https://github.com/OrzMC/OrzMCLive/actions/runs/47959271082)）：

- `CAMERA_RECOVERY_REPRO assigned=spectator`：目标已作为摄像机玩家进入 spectator。
- `cam_res_target was killed` 后自动重生。
- `CAMERA_RECOVERY_REPRO respawn-gamemode=spectator-not-restored`：重生后目标仍为 spectator（同一场景内 `assert_no_log` 断言没有 `CAMERA_RECOVERY_RESTORE_START … reason=target-rejoin` 或 `RESTORED … reason=target-respawn`）。
- `CAMERA_RECOVERY_STATUS … phase=ACTIVE sessions=1`：会话在重生后仍处于活动状态，账本没有被收敛。
- 只有操作者退出后才恢复：`CAMERA_RECOVERY_VERIFY … reason=operator-quit match=true`、`CAMERA_RECOVERY_RESTORED reason=operator-quit`、`CAMERA_RECOVERY_REPRO recovered-only-after-operator-quit`。

影响面：目标死亡/重生后到下一次触发（操作者退出、`clear`、插件禁用）之间，玩家会停留在被隐藏的 spectator 摄像机状态，且适配层不会主动恢复。

根因：适配层只监听 `PlayerJoinEvent`/`PlayerQuitEvent`，没有 `PlayerRespawnEvent` 处理；`onJoin` 不覆盖重生。

### 死亡/重生恢复语义（已决策：选项 B，已实现）

用户于 2026-12-08 采纳推荐方案 B：只恢复控制状态，不返还死亡掉落。实现与验证：

- 适配层新增 `PlayerRespawnEvent` 处理：事件中记录重生点，下一 tick 执行恢复（等客户端完成重生）。
- `PlayerSnapshot#restoreControlState` 只恢复游戏模式、隐身、碰撞、重力、飞行权限、无敌与 CameraOperator 隐藏状态；**不动**物品栏、生命、饥饿、经验与位置。
- 位置保留重生点，而不是快照位置；若操作者在线，先以操作者身份下发 `cam camera clear` 释放上游状态，否则记录 `CAMERA_RECOVERY_RESPAWN_UPSTREAM_SKIPPED reason=operator-offline`。
- 校验使用 `scope=control-state`（不含位置/物品栏/生命），失败则保持 `RECOVERY_PENDING`。
- 账本写入 `phase=RESTORED`、`restoreReason=target-respawn`、`respawnedAt`。

证据（[Run #47967021232](https://github.com/OrzMC/OrzMCLive/actions/runs/47967021232)，场景 `camera-recovery-target-respawn`）：

- 前置：`precondition=target-is-camera-spectator`。
- `/kill` 后：`CAMERA_RECOVERY_RESPAWN phase=ACTIVE respawn=5.50,-60.00,0.50`。
- `CAMERA_RECOVERY_RELEASE_DISPATCH reason=target-respawn dispatched=true`（操作者在线时释放上游）。
- `CAMERA_RECOVERY_VERIFY reason=target-respawn scope=control-state match=true gameMode=SURVIVAL invisible=false collidable=true gravity=true allowFlight=false pos=5.50,-60.00,0.50 mismatch=none`。
- `CAMERA_RECOVERY_RESTORED reason=target-respawn scope=control-state`；服务端自证 `respawn-gamemode=matches-baseline`、`respawn-pos=respawn-point-not-pre-death`。
- 之后操作者退出：`assert_no_log` 确认没有第二次 `RESTORE_START/RESTORED reason=operator-quit`（不重复恢复）。

已知边界：若重生恢复失败转为 `RECOVERY_PENDING`，之后目标重连走的是完整快照恢复（会回滚物品栏）。该组合未验证，属已知限制。

### T8 — 跨维度恢复（PASS）

场景 `camera-recovery-cross-dimension.json`：目标在下界平台（`forceload` 保证区块加载）被分配为摄像机玩家，操作者退出后恢复。

证据（[Run #47967021232](https://github.com/OrzMC/OrzMCLive/actions/runs/47967021232)）：

- 前置：`precondition=target-in-nether`。
- `CAMERA_RECOVERY_VERIFY reason=operator-quit match=true world=fukurou-world_nether pos=1.50,65.00,1.50 mismatch=none`。
- 服务端自证：`dimension=restored-to-nether`（NBT `Dimension` 检查）、`dimension-pos-x=matches-baseline`、`dimension-pos-y=platform`、`dimension-gamemode=matches-baseline`。

### T9 — 非 OP 操作者的最小权限路径（PASS）

CameraOperator 2.1.1 的 `cameraoperator.admin` 默认 OP，因此无法用 OP 账号验证最小权限。新增**仅测试用**夹具插件 `plugin/permission-fixture`（`OrzMCPermissionFixture`），从 `config.yml` 给指定玩家附加显式权限；夹具日志明确标注 TEST ONLY。

场景 `camera-recovery-least-privilege.json`：三名玩家全部 `op: false`；`cam_perm_op` 只持有 `cameraoperator.admin` 与 `orzmc.camera.manage`；`cam_intruder` 无任何授予。

证据（[Run #47967021232](https://github.com/OrzMC/OrzMCLive/actions/runs/47967021232)）：

- `PERMISSION_FIXTURE_GRANTED player=cam_perm_op op=false perms=cameraoperator.admin,orzmc.camera.manage cameraoperator.admin=true orzmc.camera.manage=true`。
- 非 OP 操作者完成 `start` → `STATUS phase=ACTIVE` → 断线恢复：`VERIFY match=true`、`RESTORED reason=operator-quit`、`least-privilege-gamemode=matches-baseline`、`least-privilege-inventory=diamond-3`。
- `cam_intruder` 的 `/camera-recovery start` 与 `/cam camera clear` 均被拒绝（客户端 `Unknown or incomplete command`），且服务端没有 `CAMERA_RECOVERY_START` 记录。
- 该 job 额外断言整个运行没有任何玩家被 op（`Made .* a server operator` 计数为 0）。

结论：最小权限路径成立 —— 操作者只需两项显式权限，不需要 OP；摄像机目标不需要任何权限。夹具仅用于隔离 CI，不进入生产。

### 仍未处理的 P0 项

- **隐私退出 / 排除名单**：设计要求见 [ADR-0004](0004-camera-privacy-optout.md)（PROPOSED，待用户批准）。
- 纯客户端重连与进程内真实重启：固定版本 fukurou 无法表达，已用等价路径覆盖并在 `docs/architecture/isolated-test-harness.md` 记录偏差。
- 多摄像机：上游只支持单组全局 operator/camera pair。
- 生产部署：未批准。

### 原始三个候选方案（保留作决策记录）

| 选项 | 行为 | 代价 / 风险 |
|---|---|---|
| A 完全回滚 | 恢复位置、模式、可见性，并返还死亡前的物品栏 | 与“死亡掉落”冲突，存在刷物品与行为不可预期风险 |
| B 只恢复控制状态（**已采纳**） | 恢复游戏模式、可见性、碰撞/重力/飞行；**不返还**死亡掉落；位置保留重生点；账本 `RESTORED` + `reason=target-respawn` | 需要明确位置语义（已定为重生点）|
| C 死亡即终止会话 | 目标死亡时不恢复状态，只清理 CameraOperator 上游分配并把会话置为终态 | 玩家重生后可能仍是 spectator，需要额外模式修正 |

实现前还需要确认：目标死亡时应释放上游 `cam camera clear` 的时机（死亡事件中调用是否安全）、死亡时的 HUD 与 spectator 残留、以及是否需要在 `PlayerRespawnEvent` 之后再对比一次状态。

### 仍未覆盖

- 跨维度恢复（目标在下界/末地被分配后断线）。
- 摄像机账号最小权限（无 OP）。
- 纯客户端重连、进程内真实重启（框架限制）。
- 隐私退出/排除名单（requirements 第 33/50 行要求纳入首版，尚无设计与验证）。
