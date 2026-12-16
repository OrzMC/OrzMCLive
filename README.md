# OrzMC Live

> OrzMC 服务器的 7×24 小时直播、实时观测与受控互动平台。

**当前阶段：P1 直播链路验证进行中**  
- P0 摄像机核心能力已在隔离环境通过（`plugin/camera-bridge`，生产部署未批准）。  
- P1 直播链路 L3 已在直播机真机通过（`streaming/`，ffmpeg 直采直推）；L4 长稳待批准与排期。  
- P2 状态观测、P3 互动控制、P4 自动摄影仍为设计阶段，未启动实现。  
- 主线里程碑、验收与待决策见 [路线图](docs/roadmap/README.md)。

## 项目目标

构建一套长期稳定运行的 Minecraft 直播与互动观测系统：观众共享同一直播画面；网页提供玩家与服务器状态、世界地图和摄像机控制申请；摄像机控制由统一后端仲裁；直播媒体链路与互动控制链路相互隔离。

## 当前已确认的方向

- 第一阶段单摄像机、单画面，架构预留多摄像机。
- 独立 Minecraft Spectator 摄像机账号；不授予 OP。
- 摄像机客户端负责真实游戏画面，首版由 ffmpeg 直采直推（ADR-0006；OBS 路径推迟）。
- 第一阶段仅 YouTube 单平台（Bilibili 冻结，ADR-0005 D3/D7），不先自建媒体服务器。
- 独立 Backend API + WebSocket 管理状态、权限、控制权和队列。
- BlueMap 提供世界地图能力。
- 同一时刻最多一名观众获得临时控制权，默认租约 3 分钟；管理员可接管。
- 直播、网页、地图、摄像机分别故障隔离。
- 所有设计先文档评审，未经确认不进入实现。

## 关键文档

- [产品范围与用户角色](docs/product/requirements.md)
- [总体架构](docs/architecture/overview.md)
- [架构图源文件](docs/architecture/diagram.md)
- [模块边界](docs/architecture/modules.md)
- [摄像机技术路线评估](docs/architecture/camera-route-assessment.md)
- [P0 摄像机核心能力验证方案](docs/architecture/camera-p0-validation.md)
- [隔离测试框架与 CI 方案](docs/architecture/isolated-test-harness.md)
- [技术验证清单](docs/architecture/technical-validation.md)
- [决策记录](docs/decisions/README.md)
- [安全与隐私](docs/security/security.md)
- [接口与事件协议草案](docs/protocol/overview.md)
- [控制平面协议契约](docs/protocol/control-plane-contract.md)
- [直播链路可靠性设计](docs/operations/streaming-reliability.md)
- [部署与可靠性](docs/operations/deployment.md)
- [路线图与里程碑（主线）](docs/roadmap/README.md)
- [进度与证据归档](docs/roadmap/progress-log.md)
- [AI 智能体协作规范](AGENTS.md)

## 设计原则

1. **Control Plane / Media Plane 分离**：控制平面负责指令、权限、状态；媒体平面负责画面采集、编码和分发。
2. **共享视频流**：观众数量增长不应导致 Minecraft 客户端数量线性增长。
3. **单一控制权仲裁**：任何摄像机控制必须经过 Backend 的租约与权限检查。
4. **Paper 低负载**：事件驱动采集，动态状态低频采样，不让观众请求直接穿透到游戏服。
5. **故障隔离**：互动平台不可用时直播继续；摄像机或 OBS 故障不应拖垮 Paper。
6. **可替换适配器**：摄像机客户端、直播平台和地图能力通过边界适配，避免过早绑定单一实现。
7. **先验证再承诺**：Minecraft 26.2 / Java 25 / Paper API 的兼容性必须以实际测试和上游证据为准。

## 当前不做 / 范围边界

- 不实现 P2/P3/P4（Backend、Web、互动控制、自动摄影）产品代码，除非路线图对应里程碑获批。
- 不批准生产部署：真实玩家不得被分配为独立 camera player。
- 第一人称观察是首版必须能力，未通过实测前不得宣称已满足。
- 首版采用预设机位、预设路径和玩家跟随；自由飞行作为后续版本能力。
- 不引入自建媒体服务器作为第一阶段前置条件；不使用客户端推流 mod。
- 不将任意 Minecraft 命令或 RCON 暴露给浏览器；不将推流密钥或令牌写入仓库/日志。
- Bilibili 平台冻结（账号条件未满足），首版仅 YouTube。

## 方案变更流程

新想法先记录为待讨论问题或 GitHub Issue；评审后更新对应文档和 ADR。只有明确批准进入实现阶段后，才建立实现任务。详见 [AGENTS.md](AGENTS.md)。


## 仓库目录

```text
OrzMCLive/
├── plugin/                 # Paper 插件职责规划
│   ├── player-observer/
│   ├── camera-bridge/
│   └── permissions/
├── camera/                 # 摄像机客户端与自动摄影规划
│   ├── client/
│   ├── automation/
│   └── adapters/
├── backend/                # 控制平面服务规划
│   ├── api/
│   ├── websocket/
│   ├── camera-manager/
│   ├── control-queue/
│   ├── scheduler/
│   └── monitoring/
├── web/                    # 观众与管理 Web 平台规划
├── deployment/             # OBS、容器化与运维规划
│   ├── obs/
│   ├── docker/
│   └── scripts/
├── docs/                   # 产品、架构、协议、安全、路线图、ADR
├── .github/                # Issue / PR 模板
├── AGENTS.md               # AI 智能体协作规则
└── CONTRIBUTING.md
```

当前可运行实现仅限：`plugin/camera-bridge`（P0 恢复适配器）与 `streaming/`（P1 直播推流、探测、宿主编排）。
`backend/`、`web/`、`camera/`、`deployment/`、`plugin/player-observer` 等仍为设计占位。
