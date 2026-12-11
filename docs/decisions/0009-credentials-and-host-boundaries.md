# ADR-0009：多部署凭证策略与直播机载体边界

- Status: ACCEPTED（2026-12-11 用户确定按通行做法落地：受控机器 + BYO 凭证）
- Date: 2026-12-11
- Owners: OrzMC
- 关联：[ADR-0006](0006-capture-and-push-route.md)、[ADR-0008](0008-broadcast-host-options.md)

## Context

两个问题在决定 P1 之后的部署形态：

1. **直播机必须是委托方的实物设备吗？**
2. **用 YouTube Data API 创建的应用，能否免费发布给其他账号使用？**

以下事实来自 Google 官方文档（2026-12-11 查证）：

- OAuth 同意屏幕为 **Testing**（External）时签发的 refresh token **7 天过期**（`name/email/profile` 之外的 scope）。
- **公共应用只要使用访问用户数据的 scope，就必须完成验证（verification）**；使用 sensitive/restricted scope 的生产应用必须提交审核后才能请求这些 scope。
- 验证要求：拥有并验证域名（Search Console）、应用主页、隐私政策、服务条款、授权重定向 URI/来源的域名归属。
- YouTube Data API 默认配额为 **每个项目每天 10,000 单位**（另有 100 次 `search.list`、100 次 `videos.insert`/天），可在 Cloud Console 查看用量；配额提升需申请。
- Google OAuth 政策要求**测试项目与生产项目分离**。

## 问题 1：直播机必须是自有实物设备吗？

**不是。** 需要的是"委托方长期可控、具备渲染与稳定上行能力的机器"，所有权形式不限：

| 载体 | 可用性 | 说明 |
|---|---|---|
| 闲置 PC / 迷你主机 / NAS | ✅ 推荐 | 一次性成本，可 GPU 加速，可装虚拟声卡 |
| 云主机（Windows/Linux） | ✅ 可用 | 需桌面/虚拟显示；Windows 实例成本较高，Linux 需 Xvfb + 软件渲染 |
| 托管 PC / 云桌面 | ⚠️ 视条款 | 需确认是否允许持续推流与安装客户端 |
| GitHub 托管 runner | ❌ 不可用 | 单 job ≤6h、无 GPU、无持久化、无音频设备、使用条款限制（见 ADR-0008） |
| self-hosted runner（公开仓库） | ⚠️ 高危 | fork PR 触发即 RCE；仅在限定 `workflow_dispatch` 时可用 |

硬指标（与所有权无关）：

1. 能长期在线（无人值守，断电/重启后自动恢复）
2. 能运行 Minecraft 客户端并稳定渲染（720p30 起）
3. 能安装 ffmpeg（含 `gdigrab`/`x11grab`/`avfoundation` 之一）
4. 有可采集的游戏声音路径（Windows：Stereo Mix/VB-Cable；Linux：pulse monitor / null sink；macOS：BlackHole / avfoundation）
5. 上行带宽留足余量（单路 6 Mbps 起步，双路需更高）

## 问题 2：API 应用能否免费发布给其他账号使用？

**API 与配额本身免费，但"给其他账号用"是有门槛的。** 关键在于 scope 的敏感性：

| 维度 | 事实 | 影响 |
|---|---|---|
| API 费用 | 无 | 调用不收费 |
| 配额 | 每个项目 **10,000 单位/天**，可申请提升 | **项目级共享**：多人共用一个项目会互相挤占 |
| scope 敏感性 | `youtube` / `youtube.readonly` 等在同意屏幕中标记为 **Sensitive** | 公共应用必须完成验证 |
| 未验证 + Testing | 仅测试用户（数量上限由 Google 限制），refresh token **7 天过期** | 无法长期无人值守 |
| 验证成本 | 免费，但需要：域名所有权、主页、隐私政策、服务条款、演示说明 | 审核周期数天到数周 |
| 服务账号 | YouTube Data API 需要**用户 OAuth**（频道身份），不能只靠服务账号 | 每个频道都要有人授权 |

结论：**不建议由本项目发布一个公共应用**。要让其他部署方使用，推荐 BYO 凭证。

## Options

### A. BYO 凭证（推荐）

每个部署方在自己的 Google Cloud 项目里创建 OAuth 客户端并授权自己的频道。

- 优点：无需 OAuth 验证；配额各自独立（不会互相挤占）；凭证与频道归属清晰；OrzMC 不托管任何用户 token。
- 缺点：每个部署方要做一次 10 分钟配置（本项目提供脚本与文档）。

### B. 发布一个已验证的公共应用

- 优点：部署方零配置。
- 缺点：需要验证（域名/隐私政策/ToS/演示）；配额由所有用户共享，需要申请提升；token 与用户数据由你托管，隐私与合规责任在你；审核与运营成本持续存在。

### C. 混合

自用频道用 A（In production + 自建 client），对外提供工具但要求 BYO。

## Decision

用户于 2026-12-11 确定按通行做法（通用方式）落地：

1. **直播机**：任何"受控机器"都可以（不必是自有实物设备），只要满足 §问题 1 的 5 条硬指标；明确排除 GitHub 托管 runner。
2. **凭证**：采用 **A / C**——本项目只提供工具与配置脚本，不发布公共 OAuth 应用；每个部署方 BYO。
3. 若未来要做托管 SaaS，再单独走 B（届时补验证、配额提升与数据处理条款）。

## Consequences

- 文档需要一份"BYO 配置清单"（已部分在运行手册第 12 节）：创建项目 → 启用 YouTube Data API v3 → OAuth 桌面应用 → 授权脚本 → 存 Secrets。
- OrzMC 不承诺任何配额或可用性给第三方；第三方配额用尽与本项目无关。
- 若某部署方的 OAuth 应用停留在 Testing，必须转为 In production 才能避免 7 天过期（自用场景不需要验证，但公开给他人需要）。

## Validation

1. BYO 流程在至少两个独立 Google 账号上跑通（各自 token、各自配额）。
2. 直播机在非自有设备（如云主机）上完成 720p30 推流与 `health=good`。
3. 若选择 B，需验证：验证通过后的应用对非测试用户可授权、配额提升生效、token 长期有效。

## Unresolved

1. 是否要把 [BYO 配置指南](../operations/byo-oauth-setup.md) 的部分步骤做成交互式向导（当前为脚本 + 文档）。
2. 若未来做 SaaS，是否接受验证与隐私合规成本。
3. 第三方部署方的支持边界（只提供工具，还是提供排障支持）。
