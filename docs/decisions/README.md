# Architecture Decision Records (ADR)

状态：PROPOSED（提出）、ACCEPTED（已确认）、REJECTED（已否决）、SUPERSEDED（已取代）。

## 当前基线（以已 ACCEPTED 的 ADR 为准）
- 单摄像机起步，预留多摄像机。
- 摄像机实现：自有 Paper 恢复适配层包裹 CameraOperator（ADR-0003/0004）；原版 `/spectate` 第一人称已测（P0）。
- 采集推流：ffmpeg 直采直推替代 OBS，首版仅 YouTube（ADR-0005/0006/0007）；Bilibili 冻结。
- 控制平面与媒体平面分离；Backend 是控制权唯一仲裁点（ADR-0002，PROPOSED）。
- 默认控制租约 3 分钟，管理员可接管。
- BlueMap 作为地图能力。
- PR #4 Draft / 生产部署未批准；主线里程碑见 `docs/roadmap/README.md`。

## 已建立的提案
- [ADR-0001：摄像机技术路线优先验证顺序](0001-camera-route-priority.md) — PROPOSED，先验证 Paper 插件候选，再决定是否引入 Fabric 客户端模组。
- [ADR-0002：控制平面消息与租约安全契约](0002-control-plane-contract.md) — PROPOSED，Backend 统一仲裁、能力白名单、命令幂等与租约代次；M5 门禁。
- [ADR-0003：CameraOperator 操作者断线恢复适配方案](0003-cameraoperator-disconnect-recovery.md) — ACCEPTED；已实现隔离恢复适配器，P0 生命周期回归通过（PR #4 Draft），生产部署未批准。
- [ADR-0004：摄像机目标隐私退出与排除名单](0004-camera-privacy-optout.md) — ACCEPTED；已实现配置名单 + 自助命令，含跨进程持久化验证（Run #47999717586）。
- [ADR-0005：直播链路健康分层与 P1 验收门槛](0005-streaming-health-and-acceptance.md) — ACCEPTED（A1–A4 批准、D1–D7 采纳；平台改为 YouTube 单平台、D3 Bilibili 冻结）。
- [ADR-0006：直播采集与推流实现路线（是否保留 OBS）](0006-capture-and-push-route.md) — ACCEPTED，ffmpeg 直采直推替代 OBS，首版 YouTube 单平台。
- [ADR-0007：Java 客户端内嵌推流 mod 调研](0007-client-side-streaming-mod-survey.md) — ACCEPTED，结论：无成熟免费现成 mod，保持 ffmpeg 路线（附可复核的 API 调研数据）。
- [ADR-0008：直播运行载体选择](0008-broadcast-host-options.md) — PROPOSED，结论：托管 runner 仅用于验证（已验证），生产建议受控机器；self-hosted 需限制触发方式。
- [ADR-0009：多部署凭证策略与直播机载体边界](0009-credentials-and-host-boundaries.md) — ACCEPTED；受控机器 + BYO 凭证，配置指南见 `docs/operations/byo-oauth-setup.md`。
- [ADR-0010：L4 72 小时长稳的执行形态与分片规则](0010-l4-longrun-segmentation.md) — ACCEPTED（2026-12-15：方案 C + Live API）；已接入 `l4-host.js`，待提供 72h 机器窗口与独立观众端探针。
- [ADR-0011：无人值守的服务器登录（`/login`）](0011-unattended-login.md) — ACCEPTED（2026-12-15：A + D 回退；强制先登录成功再开播）；已接入 `run.mjs`，真机正向/错误密码负向均已通过。

## ADR 模板
创建 `NNNN-short-title.md`：

```markdown
# ADR-NNNN: 标题
- Status: PROPOSED
- Date: YYYY-MM-DD
- Owners: OrzMC

## Context
问题背景、约束和目标。

## Options
候选方案及取舍。

## Decision
选择的方案；未决定时明确写出待决策。

## Consequences
正面影响、代价、风险和迁移影响。

## Validation
验证步骤、通过标准和证据链接。
```
