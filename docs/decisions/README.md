# Architecture Decision Records (ADR)

状态：PROPOSED（提出）、ACCEPTED（已确认）、REJECTED（已否决）、SUPERSEDED（已取代）。

## 当前讨论基线
以下方向来自方案讨论，先作为设计基线，仍需用户评审后逐项记录为正式 ADR：
- 单摄像机起步，预留多摄像机。
- 摄像机实现路线尚未定案；当前优先验证 CameraOperator Paper 插件，能力不足再评估原版 Spectator / Fabric 客户端。
- OBS 直接推 Bilibili / YouTube。
- 控制平面与媒体平面分离。
- Backend 是摄像机控制权唯一仲裁点。
- 默认控制租约 3 分钟，管理员可接管。
- BlueMap 作为地图能力。

## 已建立的提案
- [ADR-0001：摄像机技术路线优先验证顺序](0001-camera-route-priority.md) — PROPOSED，先验证 Paper 插件候选，再决定是否引入 Fabric 客户端模组。
- [ADR-0002：控制平面消息与租约安全契约](0002-control-plane-contract.md) — PROPOSED，Backend 统一仲裁、能力白名单、命令幂等与租约代次。\n- [ADR-0003：CameraOperator 操作者断线恢复适配方案](0003-cameraoperator-disconnect-recovery.md) — ACCEPTED；已实现隔离恢复适配器，P0 生命周期回归通过（PR #4 Draft），生产部署未批准。
- [ADR-0004：摄像机目标隐私退出与排除名单](0004-camera-privacy-optout.md) — ACCEPTED；已实现配置名单 + 自助命令，含跨进程持久化验证（Run #47999717586）。
- [ADR-0005：直播链路健康分层与 P1 验收门槛](0005-streaming-health-and-acceptance.md) — ACCEPTED（A1–A4 批准、D1–D7 采纳；平台改为 YouTube 单平台、D3 Bilibili 冻结）。
- [ADR-0006：直播采集与推流实现路线（是否保留 OBS）](0006-capture-and-push-route.md) — PROPOSED，推荐 ffmpeg 直采直推替代 OBS，待确认直播机 OS、码率与平台层信号来源。
- [ADR-0007：Java 客户端内嵌推流 mod 调研](0007-client-side-streaming-mod-survey.md) — ACCEPTED，结论：无成熟免费现成 mod，保持 ffmpeg 路线（附可复核的 API 调研数据）。
- [ADR-0008：直播运行载体选择](0008-broadcast-host-options.md) — PROPOSED，结论：托管 runner 仅用于验证（已验证），生产建议受控机器；self-hosted 需限制触发方式。
- [ADR-0009：多部署凭证策略与直播机载体边界](0009-credentials-and-host-boundaries.md) — ACCEPTED；受控机器 + BYO 凭证，配置指南见 `docs/operations/byo-oauth-setup.md`。
- [ADR-0010：L4 72 小时长稳的执行形态与分片规则](0010-l4-longrun-segmentation.md) — PROPOSED，推荐「单次长开播 + 故障后续跑」与跨运行状态文件，解决 GitHub Actions 6h 上限与 YouTube 每日直播次数限制。
- [ADR-0011：无人值守的服务器登录（`/login`）](0011-unattended-login.md) — PROPOSED，推荐日志触发 + 键盘注入，人工模式为显式回退；密码只从环境变量读、不落日志。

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
