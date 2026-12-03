# ADR-0001：摄像机技术路线优先验证顺序

- Status: PROPOSED
- Date: 2026-12-03
- Owners: OrzMC

## Context

OrzMC Live 需要单摄像机 7×24 小时直播，支持自动摄影、固定机位、玩家跟随和经授权的人工控制。此前方案优先考虑独立 Minecraft Spectator 客户端，但近期发现 CameraOperator 2.1.1 这一 Paper/Spigot 插件候选，官方资源页列出 Minecraft 26.2 测试版本。

## Options

1. 直接自研独立客户端控制系统。
2. 先验证 CameraOperator 等 Paper 摄像机插件，能力不足时再引入 Fabric 客户端模组。
3. 只使用原版 Spectator 能力，接受自由镜头能力受限。
4. 自研渲染客户端。

## Decision

**待用户评审。** 当前建议按选项 2 排列技术验证优先级：先验证服务端插件候选，避免过早增加独立客户端模组的维护成本；若其不能满足自由视角、程序化控制或可靠性要求，再转向选项 1/3 的组合。

该建议不代表 CameraOperator 已通过 Paper 26.2 + Java 25 实测，也不代表其已具备可供 Backend 调用的稳定 API。

## Consequences

- 可先验证低复杂度方案，减少摄像机客户端维护面。
- 需审查插件的实际视角实现、权限需求和外部控制方式。
- Camera Adapter 必须保持可替换，避免 Backend 与 CameraOperator 命令耦合。
- 不得把摄像机插件的功能列表视为 OrzMC Live 的完整能力清单。

## Validation

- 在隔离测试服验证 Paper 26.2 + Java 25。
- 测试摄像机账号最小权限、固定机位、跟随玩家、LIVE 模式和路径。
- 检查 API/事件/命令集成能力。
- 测试断线、重启、跨维度和 72 小时稳定性。
- 依据验证记录决定 ACCEPTED、REJECTED 或保留混合方案。
