# 隔离测试框架评估与 CI 方案

更新日期：2026-12-05  
状态：T0 PASS；T1 PASS（原版 `/spectate` 第一人称基线）；T2 固定机位/滑轨播放、正常退出恢复 PASS；T2 操作者异常断线恢复 FAIL（摄像机玩家会滞留摄像机状态）；Run #47517977843 暴露断线恢复日志断言误匹配旧消息，已移除该无效断言；CameraOperator 第一人称 POV 不支持、公开 API 不可用；程序化桥接待设计

## 1. 目标

为 OrzMC Live 摄像机 P0 验证建立可重复、可审计、与生产环境隔离的测试环境。GitHub Actions 启动临时 Paper 服务端和真实 Java 客户端、执行有限测试步骤、收集日志与截图。它不替代人工检查第一人称画面，也不构成生产部署流程。

## 2. 测试框架：fukurou

上游：[morinoparty/fukurou](https://github.com/morinoparty/fukurou)

当前使用固定提交 `d2834e454bd6541db83bb646465f3ef565b0675c`（2.2.1），在 GitHub Actions ubuntu-24.04 上启动 Paper 26.2 build 135 / Java 25 和两个离线客户端。

fukurou 能启动 Paper、驱动多个 vanilla 客户端键盘输入、执行 RCON 控制台命令、等待客户端日志、截图并上传 `result.json`、服务端/客户端日志和截图 artifact。它不提供鼠标输入，也不自动比较截图像素。

## 3. T0 — 双客户端 Smoke Test：PASS

- Paper 26.2 / Java 25 启动成功。
- 两个离线客户端成功加入。
- RCON 命令通道、截图和 artifact 正常。
- [T0/T1 Run #26](https://github.com/OrzMC/OrzMCLive/actions/runs/47354165230)。

## 4. T1 — 原版第一人称观察：PASS（原版基线）

- 通过隔离服控制台执行原版 `/spectate`，观察者不需要 OP。
- 人工检查截图：目标转向后观察者画面同步；Shift 退出后目标移动，观察者不再跟随。
- 此结果不代表 CameraOperator 的 POV 行为通过。
- [Run #26](https://github.com/OrzMC/OrzMCLive/actions/runs/47354165230)。

## 5. T2 — CameraOperator 2.1.1 插件 Smoke：PASS

测试对象：
- JAR：`CameraOperator-Spigot-2.1.1.jar`，41,463 bytes。
- SHA-256：`891d6334b2366a70a8e3fb9144c3682f80a6fccd931d26b1fa2778100009577f`。
- Paper 26.2 build 135 / Java 25。
- 两个离线客户端：`camera_test`（OP）和 `target_a`（非 OP）。

[Run #6](https://github.com/OrzMC/OrzMCLive/actions/runs/47493611418) 完成且成功：
- JAR SHA-256 校验通过。
- Paper 成功启用 CameraOperator 2.1.1；`/version CameraOperator` 返回 2.1.1。
- 非 OP 客户端执行 `/cam help`，收到 vanilla 的 `Unknown or incomplete command`；截图确认命令不可用。
- OP 客户端执行 `/cam help`，收到插件帮助信息；截图确认包含固定镜头、滑轨、play、live、camera 等命令。
- `result.json`：1 passed、0 failed、0 error；Artifact `orzmc-live-cameraoperator-t2-paper-26.2` 已上传。

这只证明插件加载和权限/命令路径；固定机位与滑轨播放已分别由后续 Run #10/#13 验证。

### T2 扩展 — 固定机位保存与测试模式恢复：PASS（Run #7）

[Run #7](https://github.com/OrzMC/OrzMCLive/actions/runs/47496328324) 的自动化步骤通过：保存 `smoke_fixed`、`/cam list`、进入测试模式、退出测试模式；退出日志明确报告玩家状态恢复。人工检查截图确认测试模式 HUD 隐藏，退出后 HUD/快捷栏恢复。Run #10 增加了明确不同的初始视角和红色标记物：选择 `smoke_fixed` 后，截图出现红色标记物并切换到保存的镜头朝向，确认固定机位播放生效。

### T2 扩展 — 独立摄像机玩家分配与恢复：PASS（Run #8）

[Run #8](https://github.com/OrzMC/OrzMCLive/actions/runs/47497043024) 验证 `/cam operator`、`/cam camera target_a` 和 `/cam camera clear`。目标客户端截图显示：分配后进入无生命值/快捷栏 HUD 的摄像机视图；清除后收到状态恢复消息，生命值、快捷栏和手臂视图恢复。该命令指定的是独立摄像机玩家，不等于操作者观察目标第一人称 POV。Run #10 同时从操作者客户端截图确认 `target_a` 已从其画面隐藏；目标客户端则显示独立摄像机状态。清除后目标客户端恢复生命值、快捷栏和手臂视图。

### T2 扩展 — 滑轨插值播放：PASS（Run #13）

[Run #13](https://github.com/OrzMC/OrzMCLive/actions/runs/47498947194) 在隔离服中保存 8 秒滑轨路径，操作者离开路径后，由独立摄像机玩家执行 `/cam play smoke_slider`。人工检查起点、中点和终点截图：红/蓝标记物的相对位置随镜头移动而变化，确认路径插值运行并到达终点；`result.json` 为 1 passed、0 failed、0 error。

### 操作者异常断线恢复测试：FAIL（Run #14）

[Run #14](https://github.com/OrzMC/OrzMCLive/actions/runs/47499782372) 在摄像机玩家已分配的情况下强制断开操作者。目标客户端仍保持无 HUD 的摄像机状态，且没有收到恢复消息。字节码显示 `CameraListener.onQuit` 对摄像机玩家退出调用 `releaseCamera()`，对操作者退出仅调用 `clearOperator()`。这是生产使用阻断项，必须在使用前修复。

### JAR 集成能力静态检查

- `CameraOperatorPlugin` 仅公开 `onEnable()` / `onDisable()`，没有公开 session/data getter 或 Bukkit Service。
- JAR 中未发现 `setSpectatorTarget` 或原版 `/spectate` 调用；固定机位/滑轨由独立摄像机玩家 teleport 实现。
- `/cam` 命令只接受 Player CommandSender，且需要 `cameraoperator.admin`（默认 OP）；不能由 RCON/控制台直接调用。
- 原版 `/spectate` 的第一人称 POV 已由 T1 验证，因此首版建议采用原版 POV + CameraOperator 预设镜头的混合方案。

## 6. 后续阶段

1. 修复并重新验证操作者异常断线时摄像机玩家的状态恢复。
2. 验证固定机位/滑轨数据在 Paper 重启后的持久化。
3. 验证最小权限 `cameraoperator.admin`，确保操作者账号无需 OP。
4. 设计受信任控制桥接，验证目标死亡/离线/跨维度时的状态恢复。

以上剩余事项继续在隔离服验证；不连接生产服。

## 7. 安全边界

- 仅使用临时隔离服和测试账号；禁止连接 OrzMC 生产服务器。
- RCON 只用于当前 GitHub Actions Job 内部，不开放公网。
- offline-mode 仅用于隔离测试。
- 不在日志、截图或 artifacts 中输出秘密信息。
- 不修改 OrzMCPlugin、RealTime 或生产服务器。
- 本文档只定义验证，不授权插件实现、Backend、Web、OBS 或生产部署。


### Run #47517977843 — 恢复断言误匹配，截图再次确认断线后未恢复

[Run #47517977843](https://github.com/OrzMC/OrzMCLive/actions/runs/47517977843) 的 fukurou `result.json` 为 1 passed、0 failed，但这不是恢复通过。第 65 步 `wait_for_log` 匹配的是当前测试窗口内任意先前日志，不是“第 64 步截图之后的新日志”。客户端日志时间线显示：正常 `/cam camera clear` 的恢复消息在 12:10:03；重新分配 `target_a` 在 12:10:05；`camera_test` 断线在 12:10:12；之后没有新的恢复消息。断线后截图仍无生命值/快捷栏 HUD，聊天区仍显示摄像机模式提示。故断线恢复仍 FAIL。

**测试框架限制：** 当前 fukurou 固定版本的 `wait_for_log` 只按测试 reset 窗口匹配，不提供按步骤时间点设置日志游标的能力。为避免伪 PASS，已删除这条会匹配旧消息的断线恢复等待断言。后续以断线后截图及客户端/服务端日志人工核验，或先扩展 harness 的日志游标能力再恢复严格断言。
## 8. 恢复适配器回归中的框架事实（2026-12-07）

pinned fukurou（`d2834e4`，2.2.1）在有嵌套动作和日志断言方面有若干必须提前知道的行为，均已由 Run #47842851728 / #47843818607 / #47846179503 / #47851359971 验证：

1. **服务端命令的返回值不进 server.log。** `on: server` 的 `command` 通过 RCON 执行，`/data get` 的结果只回给 RCON 客户端，`logs/sessions/<n>/server.log` 里没有该行。因此不能用 `wait_for_log` 断言命令输出。
   - 可行替代一：让插件自己写结构化日志（适配层的 `CAMERA_RECOVERY_VERIFY`）。
   - 可行替代二：服务端自证——`execute store result score … run data get …` 存进计分板，再用 `execute if score … run say …` 输出；`say` 会写进 server.log。T1/T2 与 T3 采用这种方式断言游戏模式、位置和物品栏。
2. **`wait_for_log` 的窗口从测试开始算起**，不含服务器启动和客户端加入阶段。冷启动账本加载、`onJoin` 恢复这类"测试开始前已发生"的事件无法在场景内断言；改为在 fukurou 步骤之后直接 grep 上传的 `server.log`（T5 采用）。
3. **`fresh-server` 也会执行 reset 命令。** 服务器重启、客户端重新加入之后，框架仍发送 `gamemode`/`tp`/`kill`/`time`/`weather` 等重置命令，会覆盖测试开始前刚恢复的玩家状态（Run #47850357312 中 `Set cam_rst_target's game mode to Survival Mode` 出现在重连恢复 1 秒后）。断言必须在测试步骤内重新设置状态，或改用服务端日志。
4. **没有 restart 动作，`fresh-server` 会清空 `server/` 目录**（包含 `plugins/<Plugin>/` 数据）。跨进程重启的持久化验证因此采用：第一个 fukurou 运行结束 → 从 `$RUNNER_TEMP/<work-dir>/server/plugins/…` 取出账本 → 通过 `server-files` 注入 → 第二个 fukurou 运行（独立 `work-dir`）启动全新服务器。
5. **没有客户端重新连接动作。** 被 `kick` 的客户端不会自动重连，`wait_for_log` 也无法驱动重连；纯客户端重连交互仍为 BLOCKED。
6. **每次运行的成本**：一个 fresh-server 场景约 3–4 分钟（含下载缓存）；把场景拆成 matrix job 并行，比在单 job 内串行更省墙钟时间，且能隔离被踢客户端的残留状态。

## 9. 26.2 服务端断言的两个坑（T6 期间确认）

1. **`execute store result score … run data get entity <player> Pos[0]` 存入的是坐标的整数部分，不是 ×100。**
   实测：玩家 x=10.5 → 分值 10；x=8.5 → 8；x=-2.4 → -2。因此断言应写 `matches 7..9` 这类整数区间，而不是 `matches 700..900`。
   推论：位置断言要么用「整数区间」，要么用「基线分值与恢复后分值相等」（`execute if score <p> base = <p> now run say …`）。后者更稳，T1/T2、T3、T6 都使用基线比较。
2. **Minecraft 26.2 把游戏规则改成了 snake_case，并去掉了 `do` 前缀。**
   `doImmediateRespawn` / `do_immediate_respawn` 都会返回 `Incorrect argument for command`；正确写法是 `gamerule immediate_respawn true`（Paper `GameRules.IMMEDIATE_RESPAWN`，键名 `immediate_respawn`）。其他规则同理（例如 `keep_inventory`）。
   场景中凡是依赖游戏规则的步骤，都要按 26.x 名称书写。
